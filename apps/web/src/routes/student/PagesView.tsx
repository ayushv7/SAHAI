import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type {
  CloudDiagramHealth,
  Diagram,
  DiagramAnalysisJob,
  DiagramRuntimeHealth,
  PageLayout,
  PageRegion,
  ProviderStatus,
} from '@saha/shared';
import { M3Button, M3Checkbox } from '../../design-system/material3/components';
import { api, errorMessage } from '../../lib/api';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { useAsync } from '../../lib/useAsync';
import { useSettings, type DiagramAnalysisMode } from '../../stores/settings';
import { useUi } from '../../stores/ui';
import {
  DocumentDiagramCard,
  isActiveDiagramStatus,
} from '../../components/diagram/DocumentDiagramCard';
import { isWorkingDiagram } from '../../components/diagram/diagramQuality';
import { PageHeader } from '../../components/PageHeader';
import { CloudDiagramConsentDialog } from '../../components/profile/CloudDiagramConsentDialog';
import { Empty, ErrorState, Loading } from '../../components/Status';

const pct = (n: number) => `${(n * 100).toFixed(3)}%`;

function Region({ region }: { region: PageRegion }) {
  return (
    <span
      className={`page-view__region page-view__region--${region.kind}`}
      data-narration={region.text}
      data-diagram={region.kind === 'diagram' ? region.diagram_id || '' : undefined}
      style={{
        left: pct(region.x0),
        top: pct(region.y0),
        width: pct(region.x1 - region.x0),
        height: pct(region.y1 - region.y0),
      }}
    />
  );
}

function stubFromJob(chapterId: number, job: DiagramAnalysisJob): Diagram {
  return {
    id: job.diagram_id,
    title: `Diagram on page ${job.page}`,
    page: job.page,
    summary: job.stage_detail || 'Analyzing diagram locally…',
    nodes: [],
    edges: [],
    status: job.status,
    crop_url: `/api/chapters/${chapterId}/diagrams/${job.diagram_id}/crop.png`,
    crop_hash: job.crop_hash ?? null,
    cached: job.cached,
    error_code: job.error_code ?? null,
    error_message: job.error_message ?? null,
    processing_ms: job.processing_ms ?? null,
    analysis_job_id: job.job_id,
  };
}

function RuntimeHealthBanner({
  health,
  cloudHealth,
  extractor,
  diagramMode,
  onOpenProfileAiSettings,
}: {
  health: DiagramRuntimeHealth | null;
  cloudHealth: CloudDiagramHealth | null;
  extractor: ProviderStatus | null;
  diagramMode: DiagramAnalysisMode;
  onOpenProfileAiSettings: () => void;
}) {
  if (!health && !extractor) return null;
  if (extractor?.simulated) {
    return (
      <p className="diagram-health diagram-health--simulated">
        <span className="badge badge--simulated">Fixture mode</span> Showing pre-verified test
        fixtures ({extractor.name}).
      </p>
    );
  }
  if (!health) return null;
  const localReady = health.runtime_available && health.model_available;
  const activeReady = diagramMode === 'cloud' ? Boolean(cloudHealth?.ready) : localReady;

  return (
    <div
      className={`diagram-health ${activeReady ? 'diagram-health--ok' : 'diagram-health--warn'}`}
      role="status"
    >
      <span>
        <strong>{localReady ? 'Local vision ready:' : 'Local vision status:'}</strong>{' '}
        {health.runtime_available
          ? health.model_available
            ? `${health.model_name} (${health.device})`
            : `${health.model_name} not installed`
          : 'Ollama unavailable'}
        {' · '}
        <strong>OCR:</strong> {health.ocr_available ? health.ocr_engine : 'Unavailable'}
        {' · '}
        <strong>AI mode:</strong>{' '}
        {diagramMode === 'cloud'
          ? `Cloud (${cloudHealth?.model_name ?? 'Nemotron 3.5 Super VL'} · ${
              cloudHealth ? cloudHealth.status.replace('_', ' ') : 'checking'
            })`
          : 'Local (default)'}
      </span>
      {!localReady && health.detail && (
        <span className="diagram-health__detail"> — {health.detail}</span>
      )}
      {diagramMode === 'cloud' && cloudHealth && !cloudHealth.ready && (
        <span className="diagram-health__detail"> — {cloudHealth.message}</span>
      )}
      <M3Button
        variant="tonal"
        compact
        className="diagram-health__cloud-btn"
        onClick={onOpenProfileAiSettings}
      >
        {diagramMode === 'cloud' ? 'AI settings (Cloud active)' : 'AI settings in profile'}
      </M3Button>
    </div>
  );
}

function Page({
  chapterId,
  page,
  title,
  diagrams,
  jobsByDiagramId,
  cloudErrorsByDiagramId,
  autoNarrateCounts,
  cloudHealth,
  onRetryDiagram,
  onAnalyzeCloudDiagram,
  onCancelJob,
}: {
  chapterId: number;
  page: PageLayout;
  title: string;
  diagrams: Diagram[];
  jobsByDiagramId: Record<string, DiagramAnalysisJob>;
  cloudErrorsByDiagramId: Record<string, string>;
  autoNarrateCounts: Record<string, number>;
  cloudHealth: CloudDiagramHealth | null;
  onRetryDiagram: (diagramId: string, pageNumber: number) => void;
  onAnalyzeCloudDiagram: (diagramId: string, pageNumber: number) => void;
  onCancelJob: (jobId: string) => void;
}) {
  const sentences = [
    ...new Set(page.regions.filter((r) => r.kind === 'sentence').map((r) => r.text)),
  ];
  const regionDiagrams = page.regions.filter((r) => r.kind === 'diagram');
  const isDocx = page.kind === 'docx';

  return (
    <section
      className={`page-view__page${isDocx ? ' docx-page' : ''}`}
      data-page-number={page.number}
      aria-label={isDocx ? page.section_label || `Section ${page.number}` : `Page ${page.number}`}
    >
      {isDocx ? (
        <div className="docx-page__body">
          <h2 className="docx-page__heading">{page.section_label || `Section ${page.number}`}</h2>
          {(page.paragraphs ?? []).map((para, idx) => (
            <p key={idx} className="docx-page__para" data-narration={para}>
              {para}
            </p>
          ))}
          {(page.tables ?? []).map((tbl, tIdx) => (
            <div key={tIdx} className="docx-page__table-wrap">
              <table className="docx-page__table">
                <tbody>
                  {tbl.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div
            className="page-view__sheet"
            style={{ aspectRatio: `${page.width} / ${page.height}` }}
          >
            <img
              src={`/api/chapters/${chapterId}/pages/${page.number}.png`}
              alt={`${title}, page ${page.number}`}
              loading="lazy"
              width={page.width}
              height={page.height}
            />
            {/* Pointer targets only; the same text is in the list below for screen readers. */}
            <div className="page-view__regions" aria-hidden="true">
              {page.regions.map((r, i) => (
                <Region key={`${r.kind}-${i}`} region={r} />
              ))}
            </div>
          </div>
          <div className="visually-hidden">
            <h2>
              {title}, page {page.number}
            </h2>
            {regionDiagrams.map((d, i) => (
              <p key={`d-${i}`}>{d.text}</p>
            ))}
            {sentences.map((text, i) => (
              <p key={`s-${i}`}>{text}</p>
            ))}
          </div>
        </>
      )}

      {diagrams.length > 0 && (
        <div className="page-view__diagrams">
          {diagrams.map((diagram) => (
            <DocumentDiagramCard
              key={diagram.id}
              chapterId={chapterId}
              diagram={diagram}
              job={jobsByDiagramId[diagram.id] ?? null}
              cloudError={cloudErrorsByDiagramId[diagram.id] ?? null}
              autoNarrateTrigger={autoNarrateCounts[diagram.id] ?? 0}
              cloudHealth={cloudHealth}
              onRetry={onRetryDiagram}
              onAnalyzeCloud={onAnalyzeCloudDiagram}
              onCancel={onCancelJob}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** Document reader for PDF & DOCX: lazy local diagram extraction, SSE progress, OCR/vision card & narration. */
export function PagesView() {
  const chapterId = Number(useParams().chapterId);
  const { state, reload } = useAsync(
    (signal) => Promise.all([api.chapter(chapterId, signal), api.pages(chapterId, signal)]),
    `pages-${chapterId}`,
  );
  const autoNarrate = useSettings((s) => s.autoNarrateDiagramsOnScroll);
  const diagramAnalysisMode = useSettings((s) => s.diagramAnalysisMode);
  const diagramCloudConsent = useSettings((s) => s.diagramCloudConsent);
  const diagramCloudAutoAnalyze = useSettings((s) => s.diagramCloudAutoAnalyze);
  const updateSettings = useSettings((s) => s.update);
  const setProfileSheetOpen = useUi((s) => s.setProfileSheetOpen);

  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [extractor, setExtractor] = useState<ProviderStatus | null>(null);
  const [health, setHealth] = useState<DiagramRuntimeHealth | null>(null);
  const [cloudHealth, setCloudHealth] = useState<CloudDiagramHealth | null>(null);
  const [diagramsById, setDiagramsById] = useState<Record<string, Diagram>>({});
  const [jobsByDiagramId, setJobsByDiagramId] = useState<Record<string, DiagramAnalysisJob>>({});
  const [cloudErrorsByDiagramId, setCloudErrorsByDiagramId] = useState<Record<string, string>>({});
  const [autoNarrateCounts, setAutoNarrateCounts] = useState<Record<string, number>>({});
  const [pendingConsentTarget, setPendingConsentTarget] = useState<{
    diagramId: string;
    pageNumber: number;
  } | null>(null);

  const requestedPagesRef = useRef(new Set<number>());
  const narratedIdsRef = useRef(new Set<string>());

  // Cancel speech when leaving the document reader.
  useEffect(
    () => () => {
      getSpeechEngine().cancel();
    },
    [],
  );

  // Merge diagrams included inside initial PageLayout[] responses with live updates cleanly.
  const mergedDiagramsById = useMemo(() => {
    const seeded: Record<string, Diagram> = {};
    if (state.status === 'success') {
      const [, pageList] = state.data;
      for (const p of pageList) {
        for (const d of p.diagrams ?? []) {
          seeded[d.id] = d;
        }
      }
    }
    return { ...seeded, ...diagramsById };
  }, [state, diagramsById]);

  // Non-blocking fetch of diagram set, active jobs, and local vision runtime health.
  useEffect(() => {
    if (state.status !== 'success') return;
    const controller = new AbortController();
    const { signal } = controller;

    api
      .diagrams(chapterId, signal)
      .then((res) => {
        setExtractor(res.extractor);
        if (res.diagrams.length > 0) {
          setDiagramsById((prev) => {
            const next = { ...prev };
            for (const d of res.diagrams) next[d.id] = d;
            return next;
          });
        }
      })
      .catch(() => undefined);

    api
      .diagramHealth(signal)
      .then((h) => {
        setHealth(h);
      })
      .catch(() => undefined);

    api
      .diagramCloudHealth(false, signal)
      .then((ch) => {
        setCloudHealth(ch);
      })
      .catch(() => undefined);

    api
      .diagramJobs(chapterId, signal)
      .then((jobs) => {
        if (!Array.isArray(jobs)) return;
        const map: Record<string, DiagramAnalysisJob> = {};
        for (const j of jobs) {
          if (!map[j.diagram_id]) map[j.diagram_id] = j;
        }
        setJobsByDiagramId((prev) => ({ ...map, ...prev }));
      })
      .catch(() => undefined);

    return () => {
      controller.abort();
    };
  }, [chapterId, state.status]);

  // Real-time SSE stream of progressive stage updates.
  useEffect(() => {
    if (
      state.status !== 'success' ||
      !extractor ||
      extractor.simulated ||
      typeof EventSource === 'undefined'
    ) {
      return;
    }
    const source = new EventSource(`/api/chapters/${chapterId}/diagrams/events`);
    const onJob = (evt: MessageEvent<string>) => {
      try {
        const job = JSON.parse(evt.data) as DiagramAnalysisJob;
        setJobsByDiagramId((prev) => ({ ...prev, [job.diagram_id]: job }));
        if (job.diagram) {
          const completed = job.diagram;
          setDiagramsById((prev) => ({ ...prev, [completed.id]: completed }));
        } else if (job.partial_diagram) {
          const partial = job.partial_diagram;
          setDiagramsById((prev) => {
            const existing = prev[partial.id];
            return {
              ...prev,
              [partial.id]: existing && existing.nodes.length > 0 ? existing : partial,
            };
          });
        } else {
          setDiagramsById((prev) =>
            prev[job.diagram_id]
              ? prev
              : { ...prev, [job.diagram_id]: stubFromJob(chapterId, job) },
          );
        }
      } catch {
        // Ignore malformed SSE event payload safely.
      }
    };
    source.addEventListener('job', onJob as EventListener);
    return () => {
      source.removeEventListener('job', onJob as EventListener);
      source.close();
    };
  }, [chapterId, extractor, state.status]);

  const enqueuePage = useCallback(
    (pageNumber: number) => {
      if (extractor?.simulated) return;
      if (requestedPagesRef.current.has(pageNumber)) return;
      requestedPagesRef.current.add(pageNumber);
      // In Cloud mode, never automatically upload diagrams unless the student opted into both consent + auto-analyze.
      const autoCloud =
        diagramAnalysisMode === 'cloud' &&
        diagramCloudConsent &&
        diagramCloudAutoAnalyze &&
        Boolean(cloudHealth?.ready);
      api
        .analyzeDiagrams(
          chapterId,
          {
            page: pageNumber,
            preload_next: !autoCloud,
            use_cloud: autoCloud,
          },
          undefined,
          autoCloud,
        )
        .then((jobs) => {
          if (!Array.isArray(jobs) || jobs.length === 0) return;
          setJobsByDiagramId((prev) => {
            const next = { ...prev };
            for (const j of jobs) next[j.diagram_id] = j;
            return next;
          });
          setDiagramsById((prev) => {
            const next = { ...prev };
            for (const j of jobs) {
              if (j.diagram) next[j.diagram_id] = j.diagram;
              else if (!next[j.diagram_id]) next[j.diagram_id] = stubFromJob(chapterId, j);
            }
            return next;
          });
        })
        .catch(() => undefined);
    },
    [
      chapterId,
      cloudHealth?.ready,
      diagramAnalysisMode,
      diagramCloudAutoAnalyze,
      diagramCloudConsent,
      extractor?.simulated,
    ],
  );

  // Enqueue analysis when pages scroll into view (only in non-simulated real mode).
  useEffect(() => {
    if (!root || state.status !== 'success' || !extractor || extractor.simulated) return;
    if (typeof IntersectionObserver === 'undefined') {
      enqueuePage(1);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const pStr = entry.target.getAttribute('data-page-number');
          const pNum = pStr ? Number(pStr) : NaN;
          if (Number.isFinite(pNum) && pNum >= 1) enqueuePage(pNum);
        }
      },
      { threshold: 0.1 },
    );
    root.querySelectorAll('[data-page-number]').forEach((el) => {
      observer.observe(el);
    });
    return () => {
      observer.disconnect();
    };
  }, [enqueuePage, extractor, root, state.status]);

  // Explicit opt-in scroll-triggered narration with dwell debounce (prevents scroll jitter repeats).
  useEffect(() => {
    if (!root || !autoNarrate || typeof IntersectionObserver === 'undefined') return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const did = entry.target.getAttribute('data-diagram-card');
          if (!did) continue;
          if (!entry.isIntersecting) {
            const pending = timers.get(did);
            if (pending) {
              clearTimeout(pending);
              timers.delete(did);
            }
            continue;
          }
          if (narratedIdsRef.current.has(did) || timers.has(did)) continue;
          const d = mergedDiagramsById[did];
          if (!d || isActiveDiagramStatus(d.status)) continue;
          const t = setTimeout(() => {
            timers.delete(did);
            if (narratedIdsRef.current.has(did)) return;
            narratedIdsRef.current.add(did);
            setAutoNarrateCounts((prev) => ({ ...prev, [did]: (prev[did] ?? 0) + 1 }));
          }, 350);
          timers.set(did, t);
        }
      },
      { threshold: 0.55 },
    );

    root.querySelectorAll('[data-diagram-card]').forEach((el) => {
      observer.observe(el);
    });
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      observer.disconnect();
    };
  }, [autoNarrate, mergedDiagramsById, root]);

  const handleRetryDiagram = useCallback(
    (diagramId: string, pageNumber: number) => {
      narratedIdsRef.current.delete(diagramId);
      api
        .analyzeDiagrams(chapterId, {
          page: pageNumber,
          diagram_id: diagramId,
          force: true,
          preload_next: false,
        })
        .then((jobs) => {
          setJobsByDiagramId((prev) => {
            const next = { ...prev };
            for (const j of jobs) next[j.diagram_id] = j;
            return next;
          });
        })
        .catch(() => undefined);
    },
    [chapterId],
  );

  const runCloudAnalysisNow = useCallback(
    (diagramId: string, pageNumber: number, grantedConsent: boolean) => {
      setCloudErrorsByDiagramId((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([k]) => k !== diagramId)),
      );
      api
        .analyzeDiagrams(
          chapterId,
          {
            page: pageNumber,
            diagram_id: diagramId,
            force: true,
            preload_next: false,
            use_cloud: true,
          },
          undefined,
          grantedConsent,
        )
        .then((jobs) => {
          setJobsByDiagramId((prev) => {
            const next = { ...prev };
            for (const j of jobs) next[j.diagram_id] = j;
            return next;
          });
        })
        .catch((err: unknown) => {
          setCloudErrorsByDiagramId((prev) => ({
            ...prev,
            [diagramId]: errorMessage(err),
          }));
        });
    },
    [chapterId],
  );

  const handleAnalyzeCloudDiagram = useCallback(
    (diagramId: string, pageNumber: number) => {
      if (!diagramCloudConsent) {
        setPendingConsentTarget({ diagramId, pageNumber });
        return;
      }
      runCloudAnalysisNow(diagramId, pageNumber, true);
    },
    [diagramCloudConsent, runCloudAnalysisNow],
  );

  const handleCancelJob = useCallback(
    (jobId: string) => {
      api
        .cancelDiagramJob(chapterId, jobId)
        .then((job) => {
          setJobsByDiagramId((prev) => ({ ...prev, [job.diagram_id]: job }));
        })
        .catch(() => undefined);
    },
    [chapterId],
  );

  const allDiagrams = useMemo(() => Object.values(mergedDiagramsById), [mergedDiagramsById]);
  const title = state.status === 'success' ? state.data[0].title : 'Pages';

  return (
    <>
      <PageHeader title={title} eyebrow="Document reader">
        <p className="lede">
          Original pages and diagrams in place. Scroll to analyze diagrams locally with OCR and
          Qwen3-VL, explore parts by keyboard or click, and listen to verified explanations.{' '}
          <Link to={`/learn/${chapterId}`}>Back to the lesson</Link>
        </p>
        <div className="page-view__toolbar">
          <div className="page-view__autonarrate">
            <M3Checkbox
              checked={autoNarrate}
              label="Auto-read diagram explanations on scroll"
              onChange={(checked) => {
                updateSettings({ autoNarrateDiagramsOnScroll: checked });
              }}
            />
          </div>
          <RuntimeHealthBanner
            health={health}
            cloudHealth={cloudHealth}
            extractor={extractor}
            diagramMode={diagramAnalysisMode}
            onOpenProfileAiSettings={() => {
              setProfileSheetOpen(true);
            }}
          />
        </div>
        <CloudDiagramConsentDialog
          open={Boolean(pendingConsentTarget)}
          onClose={() => {
            setPendingConsentTarget(null);
          }}
          onConfirmed={() => {
            if (pendingConsentTarget) {
              runCloudAnalysisNow(
                pendingConsentTarget.diagramId,
                pendingConsentTarget.pageNumber,
                true,
              );
              setPendingConsentTarget(null);
            }
          }}
        />
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading pages…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load the pages." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (state.data[1].length === 0 ? (
          <Empty title="This document has no pages to show." />
        ) : (
          <div className="page-view" ref={setRoot}>
            {state.data[1].map((page) => {
              const rawPageDiags = allDiagrams.filter((d) => d.page === page.number);
              const healthyDiags = rawPageDiags.filter(
                (d) =>
                  isWorkingDiagram(d) ||
                  isActiveDiagramStatus(d.status) ||
                  d.status === 'model_unavailable' ||
                  d.status === 'ocr_unavailable',
              );
              const pageDiags = healthyDiags.length > 0 ? healthyDiags : rawPageDiags.slice(0, 1);
              return (
                <Page
                  key={page.number}
                  chapterId={chapterId}
                  page={page}
                  title={title}
                  diagrams={pageDiags}
                  jobsByDiagramId={jobsByDiagramId}
                  cloudErrorsByDiagramId={cloudErrorsByDiagramId}
                  autoNarrateCounts={autoNarrateCounts}
                  cloudHealth={cloudHealth}
                  onRetryDiagram={handleRetryDiagram}
                  onAnalyzeCloudDiagram={handleAnalyzeCloudDiagram}
                  onCancelJob={handleCancelJob}
                />
              );
            })}
          </div>
        ))}
    </>
  );
}
