import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from 'react';
import { Link } from 'react-router';
import type {
  CloudDiagramHealth,
  Diagram,
  DiagramAnalysisJob,
  DiagramAnalysisStatus,
  DiagramAskResponse,
  DiagramEdge,
  DiagramNode,
} from '@saha/shared';
import { M3Button, M3Progress, M3TextField } from '../../design-system/material3/components';
import { api, errorMessage } from '../../lib/api';
import { getSpeechEngine, subscribeSpeechChange } from '../../lib/speech/useReadAloud';
import { useSettings } from '../../stores/settings';
import { InteractiveDiagramStructure } from './InteractiveDiagramStructure';

const ACTIVE_STATUSES = new Set<DiagramAnalysisStatus>([
  'queued',
  'rendering_page',
  'detecting_diagram',
  'extracting_labels',
  'running_local_vision',
  'building_relationships',
  'validating_results',
]);

const PIPELINE_STEPS: { key: DiagramAnalysisStatus; label: string }[] = [
  { key: 'queued', label: 'Queued' },
  { key: 'rendering_page', label: 'Prepare crop' },
  { key: 'detecting_diagram', label: 'Detect region' },
  { key: 'extracting_labels', label: 'Local OCR' },
  { key: 'running_local_vision', label: 'Local Qwen3-VL' },
  { key: 'building_relationships', label: 'Trace connections' },
  { key: 'validating_results', label: 'Validate' },
];

export function isActiveDiagramStatus(status?: DiagramAnalysisStatus): boolean {
  return Boolean(status && ACTIVE_STATUSES.has(status));
}

function statusMeta(
  diagram: Diagram,
  job?: DiagramAnalysisJob | null,
): {
  label: string;
  tone: 'neutral' | 'active' | 'ok' | 'warn' | 'error';
} {
  const status = job?.status ?? diagram.status ?? 'complete';
  switch (status) {
    case 'queued':
      return { label: 'Waiting to analyze', tone: 'active' };
    case 'rendering_page':
    case 'detecting_diagram':
    case 'extracting_labels':
    case 'running_local_vision':
    case 'building_relationships':
    case 'validating_results':
      return { label: job?.stage_detail || 'Analyzing locally', tone: 'active' };
    case 'partial':
      return { label: 'Partially analyzed', tone: 'warn' };
    case 'needs_review':
      return { label: 'Analysis needs verification', tone: 'warn' };
    case 'model_unavailable':
      return { label: 'Local vision model unavailable', tone: 'error' };
    case 'ocr_unavailable':
      return { label: 'OCR unavailable', tone: 'error' };
    case 'failed':
      return { label: 'Analysis failed', tone: 'error' };
    case 'complete': {
      const originLabel =
        diagram.origin === 'cloud-openrouter' ? 'Cloud AI (OpenRouter)' : 'Local AI';
      return diagram.cached || job?.cached
        ? { label: `Analysis complete · Cached (${originLabel})`, tone: 'ok' }
        : { label: `Analysis complete · ${originLabel}`, tone: 'ok' };
    }
    default:
      return { label: 'Ready', tone: 'neutral' };
  }
}

function edgeEvidenceMeta(edge: DiagramEdge): {
  badge: string;
  summary: string;
  tone: 'verified' | 'geometric' | 'inferred' | 'uncertain';
} {
  switch (edge.verification_status) {
    case 'teacher_verified':
      return {
        badge: 'Teacher verified',
        summary: 'Teacher verified relationship.',
        tone: 'verified',
      };
    case 'visually_verified':
      return {
        badge: 'Visually verified',
        summary: 'Supported by extracted vector paths and pixel trace.',
        tone: 'verified',
      };
    case 'geometric_supported':
      return {
        badge: 'Geometric evidence',
        summary: 'Supported by pixel/edge trace between components.',
        tone: 'geometric',
      };
    case 'model_inferred':
      return {
        badge: 'Inferred by model',
        summary: 'Suggested by local vision model without confirmed wire trace — verify visually.',
        tone: 'inferred',
      };
    case 'uncertain':
    default:
      if (edge.verified) {
        return {
          badge: 'Verified',
          summary: 'Verified connection.',
          tone: 'verified',
        };
      }
      return {
        badge: 'Uncertain connection',
        summary: 'Unverified or crosses another line without a junction dot.',
        tone: 'uncertain',
      };
  }
}

function nodeEvidenceText(node: DiagramNode): string {
  switch (node.evidence_basis) {
    case 'directly_observed':
      return node.ocr_text ? `Directly observed (OCR "${node.ocr_text}")` : 'Directly observed';
    case 'geometric_pixel':
      return 'Pixel / shape region detected';
    case 'model_inferred':
      return 'Proposed by vision model';
    case 'uncertain':
      return 'Uncertain — needs visual verification';
    default:
      return node.verified ? 'Verified label' : 'Not yet verified';
  }
}

/** Build structured spoken explanation strictly from real extracted diagram analysis. */
export function buildDiagramNarrationText(diagram: Diagram): string {
  const status = diagram.status ?? 'complete';
  if (isActiveDiagramStatus(status)) {
    return `${diagram.title} on page ${diagram.page} is currently being analyzed locally.`;
  }
  if (status === 'model_unavailable' || status === 'failed') {
    const ocrPart =
      diagram.ocr && diagram.ocr.tokens.length > 0
        ? ` OCR extracted labels: ${diagram.ocr.tokens
            .map((t) => t.text)
            .slice(0, 10)
            .join(', ')}.`
        : '';
    return `${diagram.title} on page ${diagram.page}. ${diagram.error_message ?? diagram.summary}${ocrPart}`;
  }

  const parts: string[] = [];
  const domainWord = diagram.domain && diagram.domain !== 'other' ? `${diagram.domain} ` : '';
  const heading = diagram.visible_title || diagram.title;
  parts.push(`${heading}, a ${domainWord}diagram on page ${diagram.page}.`);

  const purpose = diagram.explanation?.purpose || diagram.summary;
  if (purpose) {
    parts.push(purpose.endsWith('.') ? purpose : `${purpose}.`);
  }

  if (diagram.nodes.length > 0) {
    const compNames = diagram.nodes.map((n) => n.label).join(', ');
    parts.push(`Detected components: ${compNames}.`);
    const roleDescriptions = diagram.nodes
      .filter((n) => n.detail && n.detail.toLowerCase() !== n.label.toLowerCase())
      .slice(0, 6)
      .map((n) => `${n.label}: ${n.detail.replace(/\.$/, '')}`);
    if (roleDescriptions.length > 0) {
      parts.push(`Component roles: ${roleDescriptions.join('. ')}.`);
    }
  } else {
    parts.push('No individual components could be confirmed in this region.');
  }

  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  if (diagram.edges.length > 0) {
    const verifiedLinks: string[] = [];
    const inferredLinks: string[] = [];
    for (const edge of diagram.edges) {
      const src = byId.get(edge.source)?.label ?? edge.source;
      const dst = byId.get(edge.target)?.label ?? edge.target;
      const phrase = `${src} to ${dst}${edge.connection_type ? ` (${edge.connection_type})` : ''}`;
      if (
        edge.verification_status === 'teacher_verified' ||
        edge.verification_status === 'visually_verified' ||
        edge.verification_status === 'geometric_supported' ||
        edge.verified
      ) {
        verifiedLinks.push(phrase);
      } else {
        inferredLinks.push(phrase);
      }
    }
    if (verifiedLinks.length > 0) {
      parts.push(`Visually supported connections: ${verifiedLinks.join('; ')}.`);
    }
    if (inferredLinks.length > 0) {
      parts.push(`Unverified or model-inferred connections: ${inferredLinks.join('; ')}.`);
    }
  } else {
    parts.push('Connection not verified from the available diagram.');
  }

  if (diagram.explanation?.working_steps && diagram.explanation.working_steps.length > 0) {
    parts.push(`How it works: ${diagram.explanation.working_steps.join(' ')}`);
  } else if (diagram.explanation?.how_it_works) {
    const how = diagram.explanation.how_it_works.replace(/\.$/, '');
    parts.push(`How the parts work together: ${how}.`);
  }
  if (
    diagram.explanation?.important_observations &&
    diagram.explanation.important_observations.length > 0
  ) {
    parts.push(
      `Important observations: ${diagram.explanation.important_observations.slice(0, 4).join('; ')}.`,
    );
  }
  if (diagram.explanation?.directional_flow) {
    const flow = diagram.explanation.directional_flow.replace(/\.$/, '');
    parts.push(`Directional flow: ${flow}.`);
  }
  if (diagram.uncertainties && diagram.uncertainties.length > 0) {
    parts.push(`Uncertainties: ${diagram.uncertainties.slice(0, 4).join(' ')}`);
  }
  if (diagram.missing_info && diagram.missing_info.length > 0) {
    parts.push(`Missing or unclear labels: ${diagram.missing_info.slice(0, 3).join(', ')}.`);
  }
  return parts.join(' ');
}

interface DocumentDiagramCardProps {
  chapterId: number;
  diagram: Diagram;
  job?: DiagramAnalysisJob | null;
  cloudError?: string | null;
  autoNarrateTrigger?: number;
  cloudHealth?: CloudDiagramHealth | null;
  onRetry?: (diagramId: string, page: number) => void;
  onAnalyzeCloud?: (diagramId: string, page: number) => void;
  onCancel?: (jobId: string) => void;
}

export function DocumentDiagramCard({
  chapterId,
  diagram,
  job = null,
  cloudError = null,
  autoNarrateTrigger = 0,
  cloudHealth = null,
  onRetry,
  onAnalyzeCloud,
  onCancel,
}: DocumentDiagramCardProps) {
  const id = useId();
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const diagramAnalysisMode = useSettings((s) => s.diagramAnalysisMode);
  const diagramCloudConsent = useSettings((s) => s.diagramCloudConsent);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [showInteractiveStructure, setShowInteractiveStructure] = useState(
    () => diagram.origin === 'cloud-openrouter' || diagram.nodes.length > 0,
  );
  const [speechState, setSpeechState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [askResponse, setAskResponse] = useState<DiagramAskResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const selfSpeakGuard = useRef(false);
  const isSpeakingRef = useRef(false);
  const lastAutoTrigger = useRef(0);

  const effectiveDiagram: Diagram = useMemo(() => {
    if (job?.diagram) return job.diagram;
    if (job?.partial_diagram && (diagram.nodes.length === 0 || isActiveDiagramStatus(job.status))) {
      return { ...job.partial_diagram, status: job.status, analysis_job_id: job.job_id };
    }
    return diagram;
  }, [diagram, job]);

  const status = job?.status ?? effectiveDiagram.status ?? 'complete';
  const active = isActiveDiagramStatus(status);
  const meta = statusMeta(effectiveDiagram, job);
  const byId = useMemo(
    () => new Map(effectiveDiagram.nodes.map((n) => [n.id, n])),
    [effectiveDiagram.nodes],
  );

  const selectedNode = selectedNodeId ? (byId.get(selectedNodeId) ?? null) : null;
  const selectedEdge = selectedEdgeId
    ? (effectiveDiagram.edges.find((e) => e.id === selectedEdgeId) ?? null)
    : null;

  const relatedEdgesForSelectedNode = useMemo(() => {
    if (!selectedNode) return [];
    return effectiveDiagram.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id,
    );
  }, [effectiveDiagram.edges, selectedNode]);

  useEffect(() => {
    isSpeakingRef.current = speechState !== 'idle';
  }, [speechState]);

  useEffect(() => {
    return subscribeSpeechChange(() => {
      if (selfSpeakGuard.current) {
        selfSpeakGuard.current = false;
        return;
      }
      setSpeechState('idle');
    });
  }, []);

  useEffect(() => {
    return () => {
      if (isSpeakingRef.current) {
        selfSpeakGuard.current = true;
        getSpeechEngine().cancel();
      }
    };
  }, []);

  const speakText = useCallback(
    (text: string) => {
      const engine = getSpeechEngine();
      setSpeechError(null);
      selfSpeakGuard.current = true;
      setSpeechState('playing');
      engine.speak(text, {
        rate,
        voiceURI,
        onEnd: () => {
          setSpeechState('idle');
        },
        onError: (msg) => {
          setSpeechState('idle');
          setSpeechError(msg);
        },
      });
    },
    [rate, voiceURI],
  );

  const narrationText = useMemo(
    () => buildDiagramNarrationText(effectiveDiagram),
    [effectiveDiagram],
  );

  useEffect(() => {
    if (
      autoNarrateTrigger > lastAutoTrigger.current &&
      !active &&
      (status === 'complete' || status === 'partial' || status === 'needs_review')
    ) {
      lastAutoTrigger.current = autoNarrateTrigger;
      speakText(narrationText);
    }
  }, [active, autoNarrateTrigger, narrationText, speakText, status]);

  const onPauseOrResume = () => {
    const engine = getSpeechEngine();
    if (speechState === 'playing') {
      engine.pause();
      setSpeechState('paused');
    } else if (speechState === 'paused') {
      engine.resume();
      setSpeechState('playing');
    }
  };

  const onStopSpeech = () => {
    selfSpeakGuard.current = true;
    getSpeechEngine().cancel();
    setSpeechState('idle');
  };

  const handleAskDiagram = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await api.askDiagram(
        chapterId,
        effectiveDiagram.id,
        {
          question: trimmed,
          use_cloud: diagramAnalysisMode === 'cloud' && diagramCloudConsent,
        },
        diagramCloudConsent,
      );
      setAskResponse(res);
    } catch (err: unknown) {
      setAskError(errorMessage(err));
    } finally {
      setAsking(false);
    }
  };

  const stepIndex = PIPELINE_STEPS.findIndex((s) => s.key === status);
  const isCloudAnalyzed = effectiveDiagram.origin === 'cloud-openrouter';

  return (
    <article
      className={`diagram-card diagram-card--${meta.tone}`}
      id={`diagram-${effectiveDiagram.id}`}
      data-diagram-card={effectiveDiagram.id}
      aria-labelledby={`${id}-title`}
    >
      <header className="diagram-card__header">
        <div>
          <p className="diagram-card__meta">
            <span>
              {effectiveDiagram.source_type === 'docx'
                ? `Section ${effectiveDiagram.page}`
                : `Page ${effectiveDiagram.page}`}
            </span>
            {effectiveDiagram.domain && effectiveDiagram.domain !== 'other' && (
              <span> · {effectiveDiagram.domain}</span>
            )}
            {effectiveDiagram.detection_method && (
              <span> · {effectiveDiagram.detection_method}</span>
            )}
            {effectiveDiagram.origin && (
              <span>
                {' · '}
                {isCloudAnalyzed ? 'Mode: Cloud AI (OpenRouter)' : 'Mode: Local AI'}
              </span>
            )}
            {effectiveDiagram.model_id && !effectiveDiagram.cached && (
              <span> · Model: {effectiveDiagram.model_id}</span>
            )}
            {typeof effectiveDiagram.processing_ms === 'number' &&
              effectiveDiagram.processing_ms > 0 && (
                <span> · {(effectiveDiagram.processing_ms / 1000).toFixed(1)}s</span>
              )}
          </p>
          <h3 id={`${id}-title`} className="diagram-card__title">
            {effectiveDiagram.visible_title || effectiveDiagram.title}
          </h3>
        </div>
        <div className="diagram-card__badges">
          <span className={`diagram-badge diagram-badge--${meta.tone}`} role="status">
            {meta.label}
          </span>
          {effectiveDiagram.needs_review && status === 'complete' && (
            <span className="diagram-badge diagram-badge--warn">Verify carefully</span>
          )}
          {effectiveDiagram.cached && (
            <span className="diagram-badge diagram-badge--neutral">Cached snapshot</span>
          )}
        </div>
      </header>

      {active && (
        <div className="diagram-card__progress" aria-live="polite" role="status">
          <p className="diagram-card__stage-text">{meta.label}</p>
          <M3Progress
            variant="linear"
            label={`Analyzing ${effectiveDiagram.title}`}
            value={
              stepIndex >= 0
                ? Math.round(((stepIndex + 1) / PIPELINE_STEPS.length) * 100)
                : undefined
            }
          />
          <ol className="diagram-card__stages">
            {PIPELINE_STEPS.map((step, idx) => (
              <li
                key={step.key}
                className={
                  idx < stepIndex ? 'is-done' : idx === stepIndex ? 'is-current' : 'is-pending'
                }
              >
                {step.key === 'running_local_vision' && diagramAnalysisMode === 'cloud'
                  ? 'Vision AI'
                  : step.label}
              </li>
            ))}
          </ol>
          {job && onCancel && (
            <M3Button
              variant="outlined"
              compact
              onClick={() => {
                onCancel(job.job_id);
              }}
            >
              Cancel analysis
            </M3Button>
          )}
        </div>
      )}

      {(cloudError ||
        ((status === 'model_unavailable' ||
          status === 'ocr_unavailable' ||
          status === 'failed' ||
          status === 'partial') &&
          (effectiveDiagram.error_message || job?.error_message))) && (
        <div className="diagram-card__alert" role="status">
          <p>{cloudError || effectiveDiagram.error_message || job?.error_message}</p>
        </div>
      )}

      <div className="diagram-card__body">
        {effectiveDiagram.crop_url && (
          <div className="diagram-card__visual">
            <img
              src={effectiveDiagram.crop_url}
              alt={`Extracted diagram: ${effectiveDiagram.visible_title || effectiveDiagram.title}`}
              className="diagram-card__img"
              loading="lazy"
            />
            {(effectiveDiagram.nodes.length > 0 || effectiveDiagram.edges.length > 0) && (
              <svg
                className="diagram-card__overlay"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {selectedEdge &&
                  (() => {
                    const src = byId.get(selectedEdge.source);
                    const dst = byId.get(selectedEdge.target);
                    if (!src || !dst) return null;
                    const pts = [[src.x, src.y], ...selectedEdge.via, [dst.x, dst.y]]
                      .map(([x, y]) => `${x},${y}`)
                      .join(' ');
                    const edgeTone = edgeEvidenceMeta(selectedEdge).tone;
                    return (
                      <polyline
                        points={pts}
                        className={`diagram-overlay__edge diagram-overlay__edge--${edgeTone}`}
                      />
                    );
                  })()}
                {selectedNode &&
                  (selectedNode.bbox ? (
                    <rect
                      x={selectedNode.bbox.x0}
                      y={selectedNode.bbox.y0}
                      width={Math.max(4, selectedNode.bbox.x1 - selectedNode.bbox.x0)}
                      height={Math.max(4, selectedNode.bbox.y1 - selectedNode.bbox.y0)}
                      rx={1.5}
                      className="diagram-overlay__node"
                    />
                  ) : (
                    <circle
                      cx={selectedNode.x}
                      cy={selectedNode.y}
                      r={7}
                      className="diagram-overlay__node"
                    />
                  ))}
              </svg>
            )}
          </div>
        )}

        <div className="diagram-card__details">
          {(effectiveDiagram.explanation?.purpose || effectiveDiagram.summary) && (
            <div className="diagram-card__section">
              <h4>Simple overview</h4>
              <p className="diagram-card__summary">
                {effectiveDiagram.explanation?.purpose || effectiveDiagram.summary}
              </p>
            </div>
          )}

          {effectiveDiagram.explanation?.working_steps &&
          effectiveDiagram.explanation.working_steps.length > 0 ? (
            <div className="diagram-card__section">
              <h4>How it works</h4>
              <ol className="diagram-card__steps">
                {effectiveDiagram.explanation.working_steps.map((stepText, idx) => (
                  <li key={idx}>{stepText}</li>
                ))}
              </ol>
            </div>
          ) : (
            effectiveDiagram.explanation?.how_it_works && (
              <div className="diagram-card__section">
                <h4>How it works</h4>
                <p className="diagram-card__how">{effectiveDiagram.explanation.how_it_works}</p>
              </div>
            )
          )}

          {((effectiveDiagram.explanation?.important_observations &&
            effectiveDiagram.explanation.important_observations.length > 0) ||
            effectiveDiagram.explanation?.directional_flow) && (
            <div className="diagram-card__section">
              <h4>Important observations</h4>
              {effectiveDiagram.explanation.directional_flow && (
                <p className="diagram-card__flow">
                  <strong>Flow:</strong> {effectiveDiagram.explanation.directional_flow}
                </p>
              )}
              {effectiveDiagram.explanation.important_observations &&
                effectiveDiagram.explanation.important_observations.length > 0 && (
                  <ul>
                    {effectiveDiagram.explanation.important_observations.map((obs, idx) => (
                      <li key={idx}>{obs}</li>
                    ))}
                  </ul>
                )}
            </div>
          )}

          <div
            className="diagram-card__controls"
            role="group"
            aria-label="Diagram explanation controls"
          >
            {speechState === 'idle' && (
              <M3Button
                variant="filled"
                compact
                onClick={() => {
                  speakText(narrationText);
                }}
              >
                Read diagram explanation
              </M3Button>
            )}
            {speechState === 'idle' &&
              (effectiveDiagram.explanation?.working_steps?.length ||
                effectiveDiagram.explanation?.how_it_works) && (
                <M3Button
                  variant="tonal"
                  compact
                  onClick={() => {
                    const stepsText =
                      effectiveDiagram.explanation?.working_steps &&
                      effectiveDiagram.explanation.working_steps.length > 0
                        ? effectiveDiagram.explanation.working_steps.join(' ')
                        : (effectiveDiagram.explanation?.how_it_works ?? '');
                    if (stepsText) speakText(`How this diagram works: ${stepsText}`);
                  }}
                >
                  Read working steps
                </M3Button>
              )}
            {speechState !== 'idle' && (
              <>
                <M3Button variant="filled" compact onClick={onPauseOrResume}>
                  {speechState === 'playing' ? 'Pause' : 'Resume'}
                </M3Button>
                <M3Button variant="outlined" compact onClick={onStopSpeech}>
                  Stop
                </M3Button>
                <M3Button
                  variant="tonal"
                  compact
                  onClick={() => {
                    speakText(narrationText);
                  }}
                >
                  Replay
                </M3Button>
              </>
            )}
            {onAnalyzeCloud && !active && diagramAnalysisMode === 'cloud' && (
              <M3Button
                variant={isCloudAnalyzed ? 'tonal' : 'filled'}
                compact
                onClick={() => {
                  setShowInteractiveStructure(true);
                  onAnalyzeCloud(effectiveDiagram.id, effectiveDiagram.page);
                }}
                title="Send only this cropped diagram to free OpenRouter Nemotron 3.5 Super VL"
              >
                Analyze with Cloud AI
              </M3Button>
            )}
            {onRetry && !active && (
              <M3Button
                variant="outlined"
                compact
                onClick={() => {
                  onRetry(effectiveDiagram.id, effectiveDiagram.page);
                }}
              >
                {status === 'complete' ? 'Re-analyze locally' : 'Retry analysis'}
              </M3Button>
            )}
            {effectiveDiagram.nodes.length > 0 && (
              <M3Button
                variant="outlined"
                compact
                aria-pressed={showInteractiveStructure}
                onClick={() => {
                  setShowInteractiveStructure((v) => !v);
                }}
              >
                {showInteractiveStructure ? 'Hide interactive structure' : 'Interactive structure'}
              </M3Button>
            )}
            {effectiveDiagram.nodes.length > 0 && (
              <Link
                className="button button--secondary button--compact"
                to={`/learn/${chapterId}/diagram/${effectiveDiagram.id}`}
              >
                Keyboard explorer
              </Link>
            )}
          </div>
          {diagramAnalysisMode === 'cloud' && cloudHealth && !cloudHealth.ready && (
            <p className="field__hint" role="status">
              Cloud status: {cloudHealth.message}
              {cloudHealth.admin_instructions ? ` ${cloudHealth.admin_instructions}` : ''}
            </p>
          )}
          {speechError && (
            <p className="field__error" role="status">
              {speechError}
            </p>
          )}

          {showInteractiveStructure && effectiveDiagram.nodes.length > 0 && (
            <InteractiveDiagramStructure
              diagram={effectiveDiagram}
              selectedNodeId={selectedNodeId}
              selectedEdgeId={selectedEdgeId}
              onSelectNode={setSelectedNodeId}
              onSelectEdge={setSelectedEdgeId}
            />
          )}

          {effectiveDiagram.nodes.length > 0 && (
            <div className="diagram-card__section">
              <h4>Detected components ({effectiveDiagram.nodes.length})</h4>
              <div className="diagram-parts-grid">
                {effectiveDiagram.nodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      className={`diagram-part-btn${isSelected ? ' is-selected' : ''}${
                        node.uncertain ? ' is-uncertain' : ''
                      }`}
                      aria-pressed={isSelected}
                      onMouseEnter={() => {
                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                      }}
                      onFocus={() => {
                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                      }}
                      onClick={() => {
                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                      }}
                    >
                      <span className="diagram-part-btn__label">{node.label}</span>{' '}
                      <span className="diagram-part-btn__kind">
                        ({node.kind}
                        {node.uncertain ? ', check' : ''})
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedNode && (
                <div className="diagram-card__inspector" aria-live="polite">
                  <p className="diagram-card__inspector-title">
                    <strong>{selectedNode.label}</strong> ({selectedNode.kind}) ·{' '}
                    <span>{nodeEvidenceText(selectedNode)}</span>
                  </p>
                  <p>{selectedNode.detail}</p>
                  {relatedEdgesForSelectedNode.length > 0 && (
                    <p className="diagram-card__inspector-links">
                      <strong>Relationships:</strong>{' '}
                      {relatedEdgesForSelectedNode
                        .map((e) => {
                          const otherId = e.source === selectedNode.id ? e.target : e.source;
                          const other = byId.get(otherId)?.label ?? otherId;
                          return `${other} (${edgeEvidenceMeta(e).badge})`;
                        })
                        .join('; ')}
                    </p>
                  )}
                  <M3Button
                    variant="tonal"
                    compact
                    onClick={() => {
                      const relText =
                        relatedEdgesForSelectedNode.length > 0
                          ? ` Relationships: ${relatedEdgesForSelectedNode
                              .map((e) => {
                                const otherId = e.source === selectedNode.id ? e.target : e.source;
                                const other = byId.get(otherId)?.label ?? otherId;
                                return `${other} (${edgeEvidenceMeta(e).badge})`;
                              })
                              .join('; ')}.`
                          : '';
                      speakText(
                        `${selectedNode.label}, ${selectedNode.kind}. ${selectedNode.detail}.${relText}`,
                      );
                    }}
                  >
                    Read component
                  </M3Button>
                </div>
              )}
            </div>
          )}

          <div className="diagram-card__section">
            <h4>Relationships ({effectiveDiagram.edges.length})</h4>
            {effectiveDiagram.edges.length > 0 ? (
              <ul className="diagram-edges-list">
                {effectiveDiagram.edges.map((edge) => {
                  const src = byId.get(edge.source)?.label ?? edge.source;
                  const dst = byId.get(edge.target)?.label ?? edge.target;
                  const ev = edgeEvidenceMeta(edge);
                  const isSelected = selectedEdgeId === edge.id;
                  return (
                    <li key={edge.id}>
                      <button
                        type="button"
                        className={`diagram-edge-btn${isSelected ? ' is-selected' : ''}`}
                        aria-pressed={isSelected}
                        onMouseEnter={() => {
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                        }}
                        onFocus={() => {
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                        }}
                        onClick={() => {
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                        }}
                      >
                        <span>
                          {src} → {dst}
                          {edge.connection_type ? ` (${edge.connection_type})` : ''}
                        </span>
                        <span className={`diagram-badge diagram-badge--${ev.tone}`}>
                          {ev.badge}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="field__hint">
                {active
                  ? 'Checking visible connections…'
                  : 'Connection not verified from the available diagram.'}
              </p>
            )}
            {selectedEdge && (
              <div className="diagram-card__inspector" aria-live="polite">
                <p>
                  <strong>{edgeEvidenceMeta(selectedEdge).badge}:</strong>{' '}
                  {selectedEdge.description || edgeEvidenceMeta(selectedEdge).summary}
                </p>
                <p className="field__hint">{edgeEvidenceMeta(selectedEdge).summary}</p>
                <M3Button
                  variant="tonal"
                  compact
                  onClick={() => {
                    const src = byId.get(selectedEdge.source)?.label ?? selectedEdge.source;
                    const dst = byId.get(selectedEdge.target)?.label ?? selectedEdge.target;
                    const metaInfo = edgeEvidenceMeta(selectedEdge);
                    speakText(
                      `Connection from ${src} to ${dst}. Status: ${metaInfo.badge}. ${
                        selectedEdge.description || metaInfo.summary
                      }`,
                    );
                  }}
                >
                  Read connection
                </M3Button>
              </div>
            )}
          </div>

          {effectiveDiagram.uncertainties && effectiveDiagram.uncertainties.length > 0 && (
            <div className="diagram-card__uncertainties" role="note">
              <h4>Uncertainties & items to check</h4>
              <ul>
                {effectiveDiagram.uncertainties.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {!active && (
            <form
              className="diagram-card__ask"
              onSubmit={(e) => {
                void handleAskDiagram(e);
              }}
              aria-label="Ask about this diagram"
            >
              <h4>Ask about this diagram</h4>
              <div className="diagram-card__ask-row">
                <M3TextField
                  id={`${id}-ask`}
                  label="Ask a question about this diagram"
                  placeholder="e.g., What is connected to the battery?"
                  value={question}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                  }}
                />
                <M3Button
                  type="submit"
                  variant="tonal"
                  loading={asking}
                  disabled={!question.trim()}
                >
                  Ask diagram
                </M3Button>
              </div>
              {askError && (
                <p className="field__error" role="status">
                  {askError}
                </p>
              )}
              {askResponse && (
                <div
                  className="diagram-card__inspector"
                  role="region"
                  aria-label="Diagram question answer"
                >
                  <p className="field__hint" style={{ margin: '0 0 6px' }}>
                    <strong>Source:</strong> {askResponse.origin} ({askResponse.model_id})
                    {askResponse.rate_limit_remaining
                      ? ` · Free quota left: ${askResponse.rate_limit_remaining}`
                      : ''}
                  </p>
                  <p style={{ margin: '0 0 8px' }}>{askResponse.answer}</p>
                  {askResponse.uncertainties.length > 0 && (
                    <p className="field__hint" style={{ margin: '0 0 8px' }}>
                      <strong>Uncertain:</strong> {askResponse.uncertainties.join(' ')}
                    </p>
                  )}
                  <M3Button
                    variant="tonal"
                    compact
                    onClick={() => {
                      speakText(askResponse.answer);
                    }}
                  >
                    Read answer
                  </M3Button>
                </div>
              )}
            </form>
          )}

          {effectiveDiagram.ocr && (
            <details
              className="diagram-card__ocr"
              open={
                status === 'model_unavailable' ||
                status === 'partial' ||
                status === 'ocr_unavailable'
              }
            >
              <summary>
                Extracted OCR text (separate from AI) · {effectiveDiagram.ocr.tokens.length}{' '}
                token(s)
              </summary>
              <p className="field__hint">
                Engine: {effectiveDiagram.ocr.engine} · Status: {effectiveDiagram.ocr.status}
                {effectiveDiagram.ocr.tokens.length > 0 &&
                  ` · Mean confidence ${Math.round(effectiveDiagram.ocr.mean_confidence * 100)}%`}
              </p>
              {effectiveDiagram.ocr.error && (
                <p className="field__error">{effectiveDiagram.ocr.error}</p>
              )}
              {effectiveDiagram.ocr.tokens.length > 0 ? (
                <ul className="diagram-ocr-tokens">
                  {effectiveDiagram.ocr.tokens.map((tok, idx) => (
                    <li key={idx}>
                      <code>{tok.text}</code> ({Math.round(tok.confidence * 100)}%, {tok.source})
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field__hint">No legible text tokens extracted by local OCR.</p>
              )}
            </details>
          )}
        </div>
      </div>
    </article>
  );
}
