import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { disabledInkClasses } from '@librechat/client';
import { apiBaseUrl, cvExportIssues, request } from 'librechat-data-provider';
import type { TAttachment } from 'librechat-data-provider';
import { useUnloadGuard } from '~/components/Workspace/Page/guard';
import { useLocalize } from '~/hooks';

type Catalog = {
  skills: {
    name: string;
    instruction: string;
    inputs: string;
    output: string;
    validation: string;
    example: string;
  }[];
  templates: string[];
  python: boolean;
  ai: boolean;
  piRouterModels: ('Astra' | 'Sol')[];
  cerebrasModels: string[];
};
type Report = {
  coverage: number | null;
  matched: string[];
  missing: string[];
  sections: string[];
  weak: string[];
};
const url = `${apiBaseUrl()}/api/cv`;
const field = 'w-full rounded-lg border border-border-medium bg-surface-primary p-2 text-base';
const button = `min-h-11 rounded-lg border border-border-medium px-3 font-medium hover:bg-surface-hover ${disabledInkClasses}`;
const primary = `${button} bg-surface-submit text-text-on-status hover:bg-surface-submit-hover`;
const blank = { text: '', page: 'A4', template: 'Premium ATS' };

type ExportTarget = { conversationId: string; messageId: string };
type CVSnapshot = { draft: typeof blank; source: string; job: string };

export default function CVWorkspace({
  target,
  onAttached,
}: {
  target?: ExportTarget;
  onAttached?: (target: ExportTarget, attachment: TAttachment) => void;
}) {
  const t = useLocalize();
  const modal = useRef<HTMLDialogElement>(null);
  const [catalog, setCatalog] = useState<Catalog>();
  const [draft, setDraft] = useState(blank);
  const [versions, setVersions] = useState<CVSnapshot[]>([]);
  const [job, setJob] = useState('');
  const [source, setSource] = useState('');
  const [model, setModel] = useState('');
  const [skill, setSkill] = useState(0);
  const [approved, setApproved] = useState(false);
  const [saveToChat, setSaveToChat] = useState(true);
  const [attached, setAttached] = useState(false);
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
  const [error, setError] = useState('');
  const [report, setReport] = useState<Report>();
  const [chart, setChart] = useState<string>();
  const [proposal, setProposal] = useState('');
  const [review, setReview] = useState('');
  const [code, setCode] = useState("print('Words:', len(text.split()))");
  const [file, setFile] = useState<{ url: string; name: string }>();
  const exportIssues = cvExportIssues(draft.text);
  const card = catalog?.skills[skill];
  // Snapshots only live in this mounted view; a download does not preserve source or history.
  useUnloadGuard(Boolean(draft.text || source || job || versions.length));
  useEffect(
    () => () => {
      if (file) {
        URL.revokeObjectURL(file.url);
      }
    },
    [file],
  );
  function resetResult() {
    setChart(undefined);
    setProposal('');
    setReview('');
    setReport(undefined);
  }
  function edit(patch: Partial<typeof blank>) {
    setDraft({ ...draft, ...patch });
    setApproved(false);
    setFile(undefined);
    resetResult();
  }
  function save() {
    if (draft.text || source || job) {
      const snapshot = { draft, source, job };
      setVersions((previous) => [snapshot, ...previous].slice(0, 10));
    }
  }
  function restore(snapshot: CVSnapshot) {
    save();
    setSource(snapshot.source);
    setJob(snapshot.job);
    edit(snapshot.draft);
  }
  async function perform(task: () => Promise<void>, failure: string) {
    setError('');
    setAttached(false);
    setPending((count) => count + 1);
    try {
      await task();
    } catch {
      setError(failure);
    } finally {
      setPending((count) => count - 1);
    }
  }
  function open() {
    modal.current?.showModal();
    void perform(async () => {
      setCatalog(await request.get<Catalog>(url));
      setModel('');
    }, t('com_cv_unavailable'));
  }
  function upload(input: HTMLInputElement) {
    const selected = input.files?.[0];
    input.value = '';
    if (!selected) {
      return;
    }
    void perform(async () => {
      if (selected.size > 2097152) {
        throw new Error();
      }
      const reader = new FileReader();
      const data = await new Promise<string>((resolve, reject) => {
        reader.onerror = reject;
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.readAsDataURL(selected);
      });
      const result = await request.post(url, {
        action: 'extract',
        kind: selected.name.split('.').pop()?.toLowerCase(),
        data,
      });
      save();
      setJob('');
      setSource(result.text);
      edit({ ...blank, text: result.text });
    }, t('com_cv_bad_upload'));
  }
  function suggest(python: boolean) {
    resetResult();
    void perform(
      async () => {
        const response = await request.post(
          url,
          python
            ? { action: 'python', text: draft.text, code }
            : { action: 'assist', text: draft.text, source, skill, job, model },
        );
        if (!source) {
          setSource(draft.text);
        }
        if (python && response.chart) {
          setChart(`data:image/png;base64,${response.chart}`);
        }
        setProposal(python ? response.result : response.draft);
        setReview(response.review ?? '');
      },
      python ? t('com_cv_python_error') : t('com_cv_ai_error'),
    );
  }
  function generate(format: string) {
    const destination = saveToChat ? target : undefined;
    setFile(undefined);
    void perform(
      async () => {
        const response = await request.authenticatedFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...draft,
            action: 'export',
            format,
            approved,
            target: destination,
          }),
        });
        if (!response.ok) {
          if (format === 'pdf' && response.status === 422) {
            const detail = await response.json().catch(() => null);
            if (detail?.error === 'pdf_text') {
              setError(t('com_cv_pdf_text_error'));
              return;
            }
          }
          throw new Error();
        }
        if (destination) {
          const { attachment } = (await response.json()) as { attachment: TAttachment };
          onAttached?.(destination, attachment);
          setAttached(true);
          return;
        }
        const blob = await response.blob();
        setFile({ url: URL.createObjectURL(blob), name: `document.${format}` });
      },
      t(destination ? 'com_cv_attach_error' : 'com_cv_export_error'),
    );
  }
  function renderDialog() {
    return (
      <dialog
        ref={modal}
        aria-label={t('com_cv_title')}
        className="bg-surface-primary text-text-primary m-auto max-h-[94dvh] w-[min(94vw,48rem)] max-w-none overflow-y-auto rounded-2xl shadow-xl backdrop:bg-black/50"
      >
        <div className="border-border-light bg-surface-primary sticky top-0 z-10 flex items-center justify-between border-b px-4">
          <h2 className="text-lg font-semibold">{t('com_cv_title')}</h2>
          <button
            className="size-12 text-xl"
            aria-label={t('com_ui_close')}
            onClick={() => modal.current?.close()}
          >
            ×
          </button>
        </div>
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4 p-4">
          <label>
            {t('com_cv_upload')}
            <input
              className={field}
              type="file"
              accept=".pdf,.docx,.txt,.csv,.xlsx"
              onChange={(e) => upload(e.currentTarget)}
            />
          </label>
          {source && (
            <details>
              <summary>{t('com_cv_source')}</summary>
              <pre className="max-h-60 overflow-auto break-words whitespace-pre-wrap">{source}</pre>
            </details>
          )}
          <label>
            {t('com_cv_draft')}
            <textarea
              className={field}
              rows={9}
              maxLength={60000}
              value={draft.text}
              placeholder={t('com_cv_placeholder')}
              onChange={(e) => edit({ text: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={!draft.text.trim()} onClick={save}>
              {t('com_cv_save')}
            </button>
            {versions.map((v, i) => (
              <button key={versions.length - i} className={button} onClick={() => restore(v)}>
                {t('com_cv_restore')} {versions.length - i}
              </button>
            ))}
            <button
              className={button}
              onClick={() => {
                save();
                setJob('');
                setSource('');
                edit(blank);
              }}
            >
              {t('com_cv_clear')}
            </button>
          </div>
          <span className="text-xs">{t('com_cv_versions')}</span>
          <label>
            {t('com_cv_job')}
            <textarea
              className={field}
              rows={3}
              maxLength={20000}
              value={job}
              onChange={(e) => {
                setJob(e.target.value);
                resetResult();
              }}
            />
          </label>
          <button
            className={button}
            disabled={!draft.text.trim()}
            onClick={() =>
              perform(
                async () =>
                  setReport(await request.post(url, { action: 'analyse', text: draft.text, job })),
                t('com_cv_unavailable'),
              )
            }
          >
            {t('com_cv_analyse')}
          </button>
          {report && (
            <section
              aria-live="polite"
              className="bg-surface-secondary space-y-2 rounded-lg p-3 break-words"
            >
              <p>
                {t('com_cv_coverage')}: {report.coverage === null ? '—' : `${report.coverage}%`}
              </p>
              <p>
                {t('com_cv_matched')}: {report.matched.join(', ') || '—'}
              </p>
              <p>
                {t('com_cv_missing')}: {report.missing.join(', ') || '—'}
              </p>
              <p>
                {t('com_cv_sections')}: {report.sections.join(', ') || '—'}
              </p>
              <p>
                {t('com_cv_weak')}: {report.weak.join(' · ') || '—'}
              </p>
            </section>
          )}
          {card && (
            <>
              <label>
                {t('com_cv_skill')}
                <select
                  className={field}
                  value={skill}
                  onChange={(e) => {
                    setSkill(Number(e.target.value));
                    resetResult();
                  }}
                >
                  {catalog?.skills.map((c, i) => (
                    <option key={c.name} value={i}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <details>
                <summary>{card.instruction}</summary>
                <p>{card.inputs}</p>
                <p>
                  {card.output} · {card.validation}
                </p>
                <p>{card.example}</p>
              </details>
              {catalog?.ai ? (
                <>
                  <select
                    className={field}
                    aria-label={t('com_cv_model')}
                    value={model}
                    onChange={(e) => {
                      setModel(e.target.value);
                      resetResult();
                    }}
                  >
                    <option value="">{t('com_cv_model')}</option>
                    {catalog.piRouterModels?.includes('Astra') && (
                      <option value="Astra">{t('com_cv_astra')}</option>
                    )}
                    {catalog.piRouterModels?.includes('Sol') && (
                      <option value="Sol">{t('com_cv_sol')}</option>
                    )}
                    {catalog.piRouterModels?.length === 2 && (
                      <option value="Both">{t('com_cv_both')}</option>
                    )}
                    {catalog.cerebrasModels?.map((id) => (
                      <option key={id} value={`Cerebras:${id}`}>
                        {t('com_cv_cerebras_model', { model: id })}
                      </option>
                    ))}
                  </select>
                  <button
                    className={button}
                    disabled={!model || !draft.text.trim()}
                    onClick={() => suggest(false)}
                  >
                    {t(model.startsWith('Cerebras:') ? 'com_cv_send_cerebras' : 'com_cv_send')}
                  </button>
                </>
              ) : (
                <p>{t('com_cv_offline')}</p>
              )}
            </>
          )}
          {catalog?.python && (
            <details>
              <summary>{t('com_cv_language')}</summary>
              <label>
                {t('com_cv_python')}
                <textarea
                  className={field}
                  value={code}
                  maxLength={8000}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <button
                className={button}
                disabled={!draft.text.trim()}
                onClick={() => suggest(true)}
              >
                {t('com_cv_run')}
              </button>
            </details>
          )}
          {chart && (
            <a className="underline" download="chart.png" href={chart}>
              {t('com_cv_chart')}
            </a>
          )}
          {proposal && (
            <section className="bg-surface-secondary space-y-3 rounded-lg p-3">
              <h3>{t('com_cv_proposal')}</h3>
              <p className="break-words whitespace-pre-wrap">{proposal}</p>
              {review && (
                <>
                  <h3>{t('com_cv_review')}</h3>
                  <p className="break-words whitespace-pre-wrap">{review}</p>
                </>
              )}
              <button
                className={button}
                disabled={proposal.length > 60000}
                onClick={() => {
                  save();
                  edit({ text: proposal });
                }}
              >
                {t('com_cv_use')}
              </button>
            </section>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              {t('com_cv_template')}
              <select
                className={field}
                value={draft.template}
                onChange={(e) => edit({ template: e.target.value })}
              >
                {catalog?.templates.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              {t('com_cv_page')}
              <select
                className={field}
                value={draft.page}
                onChange={(e) => edit({ page: e.target.value })}
              >
                <option value="A4">{t('com_cv_a4')}</option>
                <option value="Letter">{t('com_cv_letter')}</option>
              </select>
            </label>
          </div>
          {exportIssues.length > 0 && (
            <div role="status" className="bg-surface-secondary rounded-lg p-3">
              <p>{t('com_cv_export_validation')}</p>
              <ul className="max-h-32 overflow-auto">
                {exportIssues.map(({ line, reason }) => (
                  <li key={`${line}-${reason}`}>
                    {reason === 'columns' && t('com_cv_export_columns', { line })}
                    {reason === 'cell' && t('com_cv_export_cell', { line })}
                    {reason === 'lines' && t('com_cv_export_lines', { line })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={approved}
              disabled={!draft.text.trim() || exportIssues.length > 0}
              onChange={(e) => {
                setApproved(e.target.checked);
                setFile(undefined);
              }}
            />
            {t('com_cv_approve')}
          </label>
          {target ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={saveToChat}
                onChange={(e) => setSaveToChat(e.target.checked)}
              />
              {t('com_cv_attach')}
            </label>
          ) : (
            <p>{t('com_cv_attach_unavailable')}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {['pdf', 'docx'].map((ext) => (
              <button
                key={ext}
                className={primary}
                disabled={!approved || exportIssues.length > 0}
                onClick={() => generate(ext)}
              >
                {t('com_cv_create')} {ext.toUpperCase()}
              </button>
            ))}
          </div>
          {(busy || error || attached) && (
            <p role="status" className="bg-surface-secondary rounded-lg p-3">
              {busy ? t('com_cv_busy') : error || t('com_cv_attached')}
            </p>
          )}
          {file && (
            <div className="flex flex-wrap justify-between gap-3">
              <a className="underline" download={file.name} href={file.url}>
                {t('com_cv_download')} {file.name}
              </a>
              {file.name.endsWith('.pdf') && (
                <a className="underline" href={file.url} target="_blank" rel="noreferrer">
                  {t('com_cv_preview')}
                </a>
              )}
            </div>
          )}
        </fieldset>
      </dialog>
    );
  }
  return (
    <>
      <button
        type="button"
        className="hover:bg-surface-hover min-h-11 min-w-11 rounded-lg text-sm font-semibold"
        aria-label={t('com_cv_title')}
        onClick={open}
      >
        CV
      </button>
      {createPortal(renderDialog(), document.body)}
    </>
  );
}
