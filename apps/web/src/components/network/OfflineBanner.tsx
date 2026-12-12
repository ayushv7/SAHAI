import { useConnectivity, useNetwork } from '../../stores/network';

/** Explains what still works when the network is limited. */
export function OfflineBanner() {
  const { level } = useConnectivity();
  const demo = useNetwork((s) => s.demo);
  if (level === 'online') return null;
  const simulated = demo === level ? ' (demo network switch)' : '';
  return (
    <div className={`network-banner network-banner--${level}`} role="status">
      <div className="wrap">
        {level === 'offline' ? (
          <p>
            <strong>Offline{simulated}.</strong> Chapters you have opened on this device, their
            tutor answers and quizzes still work. Quiz answers sync when the school server is back.
          </p>
        ) : (
          <p>
            <strong>School LAN only{simulated}.</strong> No internet, and none is needed: lessons,
            live captions, the tutor and quizzes all run on the school server.
          </p>
        )}
      </div>
    </div>
  );
}
