import { useId, useState } from 'react';
import { Link } from 'react-router';
import { database } from '../lib/offline/db';
import { PageHeader } from '../components/PageHeader';

/** Accessibility statement, privacy commitments, and honest operating boundaries. */
export function AccessibilityPage() {
  const id = useId();
  const [cleared, setCleared] = useState(false);

  const clearDeviceData = async () => {
    try {
      const db = await database();
      await Promise.all([db.clear('chapters'), db.clear('attempts'), db.clear('queue')]);
    } catch {
      // Ignore environments without IndexedDB.
    }
    if (typeof window !== 'undefined' && 'localStorage' in window) {
      const keys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key?.startsWith('saha.')) keys.push(key);
      }
      for (const k of keys) window.localStorage.removeItem(k);
    }
    setCleared(true);
  };
  return (
    <div className="stack">
      <PageHeader title="Accessibility and privacy" eyebrow="SAHA commitments">
        <p className="lede">
          SAHA adapts to how each learner reads, listens, and navigates without diagnosing
          disabilities or collecting personal student accounts.
        </p>
      </PageHeader>

      <section className="section" aria-labelledby={`${id}-wcag`}>
        <h2 id={`${id}-wcag`}>Accessibility support (WCAG 2.2 AA target)</h2>
        <ul>
          <li>
            <strong>Keyboard navigation:</strong> All routes, menus, quizzes, profile settings, and
            DiagramVoice components operate with keyboard alone. In DiagramVoice, arrow keys follow
            wires, <kbd>Enter</kbd> or <kbd>Space</kbd> gives details, <kbd>O</kbd> gives a full
            overview, <kbd>V</kbd> checks verification status, and <kbd>Escape</kbd> exits.
          </li>
          <li>
            <strong>Screen readers & live regions:</strong> Only finalised caption lines are
            announced in Classroom Connect to avoid interrupting learners during partial speech.
          </li>
          <li>
            <strong>Visual & reading adaptations:</strong> Font scaling, caption scaling, wide line
            and word spacing, high contrast themes, light/dark paper modes, adjustable reading
            width, ConceptFlow reading ruler, and VisionAdapt paragraph/diagram magnification apply
            immediately and persist locally.
          </li>
          <li>
            <strong>Motion safety:</strong> Full, Reduced, and Off motion modes respect system{' '}
            <code>prefers-reduced-motion</code> and switch motion off by default for the Focus &amp;
            sensory pathway.
          </li>
          <li>
            <strong>Honest scope & limitations:</strong> Automated axe checks cover rendered views
            but do not replace manual testing with physical assistive technologies. Tactile Braille
            requires compatible external hardware. Trusted ISL support is pre-recorded clips from a
            qualified signer, when your school provides them.
          </li>
          <li>
            <strong>Experimental sign view (machine-generated) — may be inaccurate:</strong> beside
            live captions, SAHA can show signs for finished lines: clips your teachers verified, and
            fingerspelling for every other word. It is not an interpreter or a translation, and Deaf
            signers have not reviewed it. It is off until you turn it on.
          </li>
          <li>
            <strong>Pointer narration:</strong> SAHA can speak what is under your mouse or finger
            (Alt+Shift+P). Turn it off if you use NVDA, JAWS, VoiceOver or TalkBack, so you do not
            hear things twice.
          </li>
        </ul>
      </section>

      <section className="section" aria-labelledby={`${id}-privacy`}>
        <h2 id={`${id}-privacy`}>Privacy and local data</h2>
        <ul>
          <li>
            <strong>No accounts or diagnoses:</strong> Student preferences live only in this
            device’s browser storage (<code>saha.profile</code>) and never leave as medical labels.
          </li>
          <li>
            <strong>Anonymous classroom join:</strong> Devices joining Classroom Connect send only
            short browser device hints (such as Chrome or Safari), never student names.
          </li>
          <li>
            <strong>No student ranking:</strong> Teacher insights show aggregated topic mastery
            across devices only, never per-student scores.
          </li>
          <li>
            <strong>Microphone audio:</strong> Classroom speech capture requires explicit teacher
            permission, shows active recording status with a Stop control, and discards raw audio
            chunks after local transcription by default.
          </li>
        </ul>
      </section>

      <section className="section" aria-labelledby={`${id}-states`}>
        <h2 id={`${id}-states`}>Offline, LAN, and online operating states</h2>
        <ul>
          <li>
            <strong>School LAN (no internet):</strong> Live Whisper captions, ULR/OCR PDF reading,
            local Ollama tutor answers (when enabled), teacher diagram verification, and quiz sync
            keep working on the school server.
          </li>
          <li>
            <strong>Completely disconnected device:</strong> Only chapters, verified diagrams,
            cached answers, and quizzes already saved to this device (IndexedDB) are available; quiz
            answers queue safely for sync later.
          </li>
          <li>
            <strong>Full internet:</strong> Optional configured cloud services (such as Gemini
            diagram analysis when enabled by a school administrator) may operate; student data is
            never sent externally without configuration.
          </li>
        </ul>
        <p>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => {
              void clearDeviceData();
            }}
          >
            Clear saved chapters and preferences on this device
          </button>
        </p>
        {cleared && (
          <p className="field__hint" role="status">
            Saved offline chapters, queued answers, and preferences were cleared from this browser.
          </p>
        )}
        <p>
          <Link className="button button--secondary" to="/about">
            How SAHA works
          </Link>
        </p>
      </section>
    </div>
  );
}
