import { useId } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '../components/PageHeader';
import { ArchitectureDiagram } from '../components/landing/ArchitectureDiagram';
import { HeroCaptions } from '../components/landing/HeroCaptions';

const BUILD_STATUS: [string, string][] = [
  ['Uploading a chapter PDF, ULR extraction and local OCR', 'Real (PyMuPDF + local Tesseract OCR)'],
  [
    'Captions over the school network, saved transcripts',
    'Real WebSocket delivery; Scripted demo default or local faster-whisper',
  ],
  ['Listen, Captions, ConceptFlow, VisionAdapt, and settings', 'Real'],
  [
    'Tutor answers with sources',
    'Real BM25 retrieval & citations; Cached offline default or local Ollama model',
  ],
  ['Quiz that works offline, ULR question fallback, sync when back', 'Real'],
  ['DiagramVoice', 'Real navigation and audio; pre-verified or OCR/vision teacher-reviewed graphs'],
];

/** How SAHA works: the original landing page, now one click from the student home. */
export function About() {
  const id = useId();
  return (
    <>
      <div className="hero">
        <PageHeader
          title="Every student in the room can follow the lesson"
          heading={
            <>
              <span className="scribble">
                Every student
                <svg
                  viewBox="0 0 200 12"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M2 8 C 40 3, 70 11, 105 6 S 165 3, 198 7" />
                </svg>
              </span>{' '}
              in the room can follow the lesson
            </>
          }
          eyebrow="How SAHA works"
        >
          <p className="lede">
            The teacher speaks; captions appear on students’ own phones over the school Wi-Fi. The
            transcript lands in the chapter, beside a tutor that cites the textbook and a quiz that
            works without internet.
          </p>
          <div className="button-row">
            <Link className="button" to="/">
              Start learning
            </Link>
          </div>
        </PageHeader>
        <HeroCaptions />
      </div>

      <section className="section" aria-labelledby={`${id}-how`}>
        <h2 id={`${id}-how`}>Runs on the school network</h2>
        <ArchitectureDiagram />
      </section>

      <div className="columns">
        <div>
          <section className="section" aria-labelledby={`${id}-teachers`}>
            <h2 id={`${id}-teachers`}>For teachers</h2>
            <ol>
              <li>Upload a chapter PDF and your notes.</li>
              <li>
                Start a class. Students scan the QR code on your screen to follow the captions.
              </li>
              <li>End the class. The transcript is added to the chapter.</li>
            </ol>
          </section>
          <section className="section" aria-labelledby={`${id}-students`}>
            <h2 id={`${id}-students`}>For students</h2>
            <p>
              Read each chapter your way: listen with a screen reader or read aloud, or read with
              captions and searchable transcripts. Ask the tutor and jump to the exact sentence it
              is based on. Practise with the quiz offline, and explore circuit diagrams by keyboard
              and sound.
            </p>
          </section>
        </div>
        <aside aria-labelledby={`${id}-build`}>
          <h2 id={`${id}-build`}>What is real in this build</h2>
          <table className="build-table">
            <caption className="visually-hidden">Status of each feature in this demo build</caption>
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {BUILD_STATUS.map(([feature, status]) => (
                <tr key={feature}>
                  <th scope="row">{feature}</th>
                  <td>{status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="field__hint">
            Text size, contrast, spacing and pathways are in your <Link to="/profile">Profile</Link>
            . Read our <Link to="/accessibility">Accessibility &amp; privacy commitments</Link>.
          </p>
        </aside>
      </div>
    </>
  );
}
