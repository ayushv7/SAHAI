import type { HealthResponse } from '@saha/shared';
import type { AsyncState } from '../lib/useAsync';

const KIND_LABEL: Record<HealthResponse['providers'][number]['kind'], string> = {
  speech: 'Speech to text',
  tutor: 'AI tutor',
  diagram: 'Diagram reading (DiagramVoice)',
};

/** Shown whenever any capability runs on a simulated provider (SPEC honesty rules). */
export function DemoModeBadge({ health }: { health: AsyncState<HealthResponse> }) {
  // Unreachable is shown by the network indicator; this badge only reports simulated providers.
  if (health.status !== 'success') return null;
  const simulated = health.data.providers.filter((p) => p.simulated);
  if (simulated.length === 0) return null;
  return (
    <details className="demo-mode">
      <summary>Demo mode</summary>
      <div className="demo-mode__panel">
        <p>Parts of SAHA are simulated in this build:</p>
        <ul>
          {simulated.map((p) => (
            <li key={p.kind}>
              {KIND_LABEL[p.kind]}: <strong>{p.name}</strong>
            </li>
          ))}
        </ul>
        <p>Everything else, including uploads, live delivery and saved transcripts, is real.</p>
      </div>
    </details>
  );
}
