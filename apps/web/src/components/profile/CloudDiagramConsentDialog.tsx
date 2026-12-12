import CloudOutlinedIcon from '@mui/icons-material/CloudOutlined';
import PrivacyTipOutlinedIcon from '@mui/icons-material/PrivacyTipOutlined';
import { M3Button, M3Dialog } from '../../design-system/material3/components';
import { useAnnouncer } from '../../stores/announcer';
import { useSettings } from '../../stores/settings';

/**
 * First-time consent dialog shown before enabling Cloud Diagram Analysis.
 * Never activates silently and clearly describes what leaves the school device.
 */
export function CloudDiagramConsentDialog({
  open,
  onClose,
  onConfirmed,
}: {
  open: boolean;
  onClose: () => void;
  onConfirmed?: () => void;
}) {
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);

  return (
    <M3Dialog
      open={open}
      forceM3
      maxWidth="sm"
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <CloudOutlinedIcon fontSize="small" aria-hidden="true" />
          Enable free Cloud Diagram Analysis?
        </span>
      }
      onClose={onClose}
      actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <M3Button
            forceM3
            variant="tonal"
            onClick={() => {
              update({ diagramAnalysisMode: 'local' });
              announce('Kept Local analysis mode.');
              onClose();
            }}
          >
            Cancel and remain in local mode
          </M3Button>
          <M3Button
            forceM3
            variant="filled"
            onClick={() => {
              update({ diagramCloudConsent: true, diagramAnalysisMode: 'cloud' });
              announce('Cloud diagram analysis consent saved and cloud mode enabled.');
              onConfirmed?.();
              onClose();
            }}
          >
            Continue and enable cloud analysis
          </M3Button>
        </div>
      }
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <p style={{ margin: 0 }}>
          Cloud analysis sends the selected diagram image and the minimum supporting context to an
          external AI inference provider. The original PDF or DOCX is not uploaded in full by
          default. Do not use cloud analysis with confidential or sensitive documents.
        </p>
        <div
          className="m3-cloud-health-box"
          style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}
        >
          <PrivacyTipOutlinedIcon fontSize="small" aria-hidden="true" style={{ marginTop: 2 }} />
          <div>
            <strong>Sent per request:</strong> Selected diagram crop (PNG), OCR text tokens from
            that crop, nearby caption, and a non-identifying diagram ID.
            <br />
            <strong>Never sent:</strong> Full documents, student profile/pathways, microphone
            recordings, or identifiers.
          </div>
        </div>
      </div>
    </M3Dialog>
  );
}
