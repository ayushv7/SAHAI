import { useCallback, useEffect, useState } from 'react';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import type { CloudDiagramHealth } from '@saha/shared';
import {
  M3Button,
  M3Checkbox,
  M3Chip,
  M3SegmentedButton,
} from '../../design-system/material3/components';
import { api, errorMessage } from '../../lib/api';
import { useAnnouncer } from '../../stores/announcer';
import { useSettings, type DiagramAnalysisMode } from '../../stores/settings';
import { CloudDiagramConsentDialog } from './CloudDiagramConsentDialog';

const HEALTH_STATUS_LABEL: Record<CloudDiagramHealth['status'], string> = {
  ready: 'Ready',
  not_configured: 'Not configured',
  model_unavailable: 'Model unavailable',
  internet_unavailable: 'Internet unavailable',
  rate_limited: 'Rate limit reached',
  auth_failed: 'Authentication failed',
  service_error: 'Cloud inference service error',
};

/**
 * Shared "AI Analysis" section rendered inside the Sidebar Profile menu and Profile Settings page.
 * Switches cleanly between default Local analysis and privacy-consented Free Cloud analysis.
 */
export function AiAnalysisPreferenceCard() {
  const mode = useSettings((s) => s.diagramAnalysisMode);
  const consent = useSettings((s) => s.diagramCloudConsent);
  const autoAnalyze = useSettings((s) => s.diagramCloudAutoAnalyze);
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);

  const [cloudHealth, setCloudHealth] = useState<CloudDiagramHealth | null>(null);
  const [checking, setChecking] = useState(true);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);

  const loadHealth = useCallback((refresh = false, signal?: AbortSignal) => {
    setChecking(true);
    setHealthErr(null);
    api
      .diagramCloudHealth(refresh, signal)
      .then((res) => {
        setCloudHealth(res);
      })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setHealthErr(errorMessage(err));
        }
      })
      .finally(() => {
        setChecking(false);
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .diagramCloudHealth(false, ctrl.signal)
      .then((res) => {
        setCloudHealth(res);
      })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setHealthErr(errorMessage(err));
        }
      })
      .finally(() => {
        setChecking(false);
      });
    return () => {
      ctrl.abort();
    };
  }, []);

  const handleModeChange = (next: DiagramAnalysisMode) => {
    if (next === 'cloud' && !consent) {
      setConsentOpen(true);
      return;
    }
    update({ diagramAnalysisMode: next });
    announce(
      next === 'cloud'
        ? 'Diagram AI mode set to Cloud analysis (Free OpenRouter).'
        : 'Diagram AI mode set to Local analysis.',
    );
  };

  const healthBoxTone = cloudHealth
    ? cloudHealth.ready
      ? 'm3-cloud-health-box--ready'
      : 'm3-cloud-health-box--warn'
    : '';

  return (
    <section className="m3-ai-mode-card" aria-label="AI Analysis">
      <div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <h3 style={{ margin: 0 }}>AI Analysis</h3>
          <M3Chip
            label={mode === 'cloud' ? 'Cloud mode · Free AI' : 'Local mode · Default'}
            selected={mode === 'cloud'}
          />
        </div>
        <p className="field__hint" style={{ margin: '4px 0 0' }}>
          Choose how SAHA analyzes diagrams in your lessons.
        </p>
      </div>

      <M3SegmentedButton
        label="Diagram AI Analysis mode"
        value={mode}
        options={[
          { value: 'local', label: 'Local analysis' },
          { value: 'cloud', label: 'Cloud analysis' },
        ]}
        onChange={handleModeChange}
      />

      {mode === 'local' ? (
        <ul className="m3-ai-mode-details">
          <li>Uses locally available AI (Qwen3-VL), OCR, and OpenCV computer vision.</li>
          <li>Keeps diagram processing on this machine without a hosted inference API.</li>
          <li>Works offline; speed and capability depend on local hardware.</li>
        </ul>
      ) : (
        <ul className="m3-ai-mode-details">
          <li>Uses an external hosted open multimodal model (subject to free-tier limits).</li>
          <li>Sends only the selected cropped diagram image + OCR labels to OpenRouter.</li>
          <li>Generates richer diagram explanations; requires internet connectivity.</li>
        </ul>
      )}

      {consent && mode === 'cloud' && (
        <M3Checkbox
          checked={autoAnalyze}
          label="Automatically analyze diagrams when scrolled into view in Cloud mode"
          onChange={(checked) => {
            update({ diagramCloudAutoAnalyze: checked });
          }}
        />
      )}

      <div className={`m3-cloud-health-box ${healthBoxTone}`} role="status">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <strong>Cloud diagram analysis</strong>
          <M3Button
            variant="text"
            compact
            loading={checking}
            startIcon={<RefreshRounded fontSize="small" aria-hidden="true" />}
            onClick={() => {
              loadHealth(true);
            }}
          >
            Check status
          </M3Button>
        </div>

        {cloudHealth ? (
          <>
            <span>
              <strong>Provider:</strong> {cloudHealth.provider}
            </span>
            <span>
              <strong>Model:</strong> {cloudHealth.model_name} (<code>{cloudHealth.model_id}</code>)
            </span>
            <span>
              <strong>License:</strong> {cloudHealth.model_license}
            </span>
            <span>
              <strong>Status:</strong> {HEALTH_STATUS_LABEL[cloudHealth.status]} —{' '}
              {cloudHealth.message}
            </span>
            <span>
              <strong>Usage:</strong> {cloudHealth.usage_note}
              {cloudHealth.rate_limit_remaining
                ? ` (${cloudHealth.rate_limit_remaining} remaining)`
                : ''}
            </span>
            {cloudHealth.admin_instructions && (
              <span className="field__hint">{cloudHealth.admin_instructions}</span>
            )}
          </>
        ) : (
          <span>
            {healthErr || (checking ? 'Checking OpenRouter availability…' : 'Status pending')}
          </span>
        )}
      </div>

      {consent && (
        <div className="button-row">
          <M3Button
            variant="outlined"
            compact
            onClick={() => {
              update({
                diagramCloudConsent: false,
                diagramAnalysisMode: 'local',
                diagramCloudAutoAnalyze: false,
              });
              announce('Cloud consent revoked. Switched back to Local analysis.');
            }}
          >
            Revoke cloud consent
          </M3Button>
        </div>
      )}

      <CloudDiagramConsentDialog
        open={consentOpen}
        onClose={() => {
          setConsentOpen(false);
        }}
      />
    </section>
  );
}
