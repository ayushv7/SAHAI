import { useId } from 'react';
import { useSupports } from '../lib/alo/useSupports';
import { useProfile } from '../stores/settings';
import { PageHeader } from '../components/PageHeader';
import { SettingsPanel } from '../components/SettingsPanel';
import { AiAnalysisPreferenceCard } from '../components/profile/AiAnalysisPreferenceCard';
import { PathwayPicker } from '../components/profile/PathwayPicker';
import { WhyThisIsOn } from '../components/profile/WhyThisIsOn';

export function ProfilePage() {
  const id = useId();
  const pathways = useProfile((s) => s.pathways);
  const update = useProfile((s) => s.update);
  const supports = useSupports('chapter');
  return (
    <>
      <PageHeader title="Profile" eyebrow="Your learner profile">
        <p className="lede">
          Saved on this device only, even when you are offline. Nothing here is sent to anyone.
        </p>
      </PageHeader>
      <section className="section settings-panel" aria-labelledby={`${id}-paths`}>
        <h2 id={`${id}-paths`}>Pathways</h2>
        <PathwayPicker
          value={pathways}
          onChange={(next) => {
            update({ pathways: next, onboarded: true });
          }}
          legend="How do you learn best?"
        />
      </section>
      <section className="section" aria-labelledby={`${id}-supports`}>
        <h2 id={`${id}-supports`}>Supports</h2>
        <WhyThisIsOn supports={supports.all} open />
      </section>
      <section className="section settings-panel" aria-labelledby={`${id}-ai-mode`}>
        <h2 id={`${id}-ai-mode`}>Diagram AI Mode</h2>
        <AiAnalysisPreferenceCard />
      </section>
      <SettingsPanel />
    </>
  );
}
