import { useId } from 'react';
import type { ConnectedDevice } from '@saha/shared';
import { AnimatePresence, motion } from 'motion/react';
import { formatDateTime } from '@saha/ui/format';

export function devicesSummary(count: number): string {
  if (count === 0) return 'No student devices connected yet.';
  return count === 1 ? '1 student device connected' : `${count} student devices connected`;
}

/** Student devices following the class right now, updated as they join and leave. */
export function DeviceList({ devices }: { devices: ConnectedDevice[] }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="devices">
      <h2 id={`${id}-title`}>Connected devices</h2>
      <p className="devices__count" role="status">
        {devicesSummary(devices.length)}
      </p>
      {devices.length > 0 && (
        <ul className="devices__list">
          <AnimatePresence initial={false}>
            {devices.map((device) => (
              <motion.li
                key={device.id}
                className="devices__item"
                layout
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 16 }}
              >
                <span>{device.label}</span>
                <span className="record-list__meta">
                  joined <time dateTime={device.joined_at}>{formatDateTime(device.joined_at)}</time>
                </span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
      <p className="field__hint">
        Devices are described by type only. SAHA does not ask for names.
      </p>
    </section>
  );
}
