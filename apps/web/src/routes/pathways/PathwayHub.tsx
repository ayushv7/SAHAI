import { useId } from 'react';
import { Link, useParams } from 'react-router';
import { listChapters } from '../../lib/offline/chapters';
import { pathwayById, type Tool } from '../../lib/pathways';
import { useAsync } from '../../lib/useAsync';
import { StaggerItem, StaggerList } from '../../components/motion/Stagger';
import { useAnnouncer } from '../../stores/announcer';
import { useProfile } from '../../stores/settings';
import { PageHeader } from '../../components/PageHeader';
import { NotFound } from '../NotFound';

function ToolList({ tools, chapterId }: { tools: Tool[]; chapterId: number | null }) {
  return (
    <StaggerList className="tools">
      {tools.map((tool) => {
        const needsChapter = tool.tryHref.includes('{chapter}');
        const href =
          needsChapter && chapterId === null
            ? '/learn'
            : tool.tryHref.replace('{chapter}', String(chapterId));
        return (
          <StaggerItem key={tool.name} className="tool">
            <h3>{tool.name}</h3>
            <p>{tool.what}</p>
            <Link to={href}>
              Try it<span className="visually-hidden">: {tool.name}</span>
            </Link>
          </StaggerItem>
        );
      })}
    </StaggerList>
  );
}

/** Hub for one pathway: what it does, in plain language, with a way into each tool. */
export function PathwayHub() {
  const id = useId();
  const { pathwayId } = useParams();
  const pathway = pathwayById(pathwayId ?? '');
  const chosen = useProfile((s) => s.pathways);
  const update = useProfile((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);
  const chapters = useAsync((signal) => listChapters(signal), 'hub-chapters');
  if (!pathway) return <NotFound />;
  const firstChapter =
    chapters.state.status === 'success' ? (chapters.state.data.chapters[0]?.id ?? null) : null;
  const on = chosen.includes(pathway.id);

  return (
    <>
      <PageHeader title={pathway.label} eyebrow={`Pathway · ${pathway.condition}`}>
        <p className="lede">{pathway.summary}</p>
        <button
          type="button"
          className={on ? 'button button--secondary' : 'button'}
          aria-pressed={on}
          onClick={() => {
            update({
              pathways: on ? chosen.filter((p) => p !== pathway.id) : [...chosen, pathway.id],
            });
            announce(`${pathway.label} pathway ${on ? 'off' : 'on'}.`);
          }}
        >
          {on ? 'On for me' : 'Use this pathway'}
        </button>
      </PageHeader>
      {(['Classroom', 'Self-Learning'] as const).map((section) => (
        <section key={section} className="section" aria-labelledby={`${id}-${section}`}>
          <h2 id={`${id}-${section}`}>In {section}</h2>
          <ToolList
            tools={pathway.tools.filter((t) => t.section === section)}
            chapterId={firstChapter}
          />
        </section>
      ))}
      <p>
        <Link to="/pathways">All pathways</Link>
      </p>
    </>
  );
}
