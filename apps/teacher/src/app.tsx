import { Link, createBrowserRouter } from 'react-router';
import { useAppliedTheme } from '@saha/ui/theme';
import { AuthGate } from './components/AuthGate';
import { PageHeader } from './components/PageHeader';
import { Shell } from './components/Shell';
import { usePrefs } from './stores/prefs';
import { AiProviders } from './routes/AiProviders';
import { ContentReview } from './routes/ContentReview';
import { Dashboard } from './routes/Dashboard';
import { DiagramReview } from './routes/DiagramReview';
import { Insights } from './routes/Insights';
import { LiveClass } from './routes/LiveClass';
import { SignLexicon } from './routes/SignLexicon';
import { Transcripts } from './routes/Transcripts';
import { UploadPage } from './routes/UploadPage';

function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <p>
        <Link to="/">Go to the dashboard</Link>
      </p>
    </>
  );
}

/** Theme applies on the sign-in screen too; everything else needs a teacher login. */
function Root() {
  useAppliedTheme(usePrefs((s) => s.theme));
  return <AuthGate>{(logOut) => <Shell onLogOut={logOut} />}</AuthGate>;
}

export const routes = [
  {
    path: '/',
    element: <Root />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'upload', element: <UploadPage /> },
      { path: 'class', element: <LiveClass /> },
      { path: 'class/:sessionId', element: <LiveClass /> },
      { path: 'transcripts', element: <Transcripts /> },
      { path: 'diagrams', element: <DiagramReview /> },
      { path: 'insights', element: <Insights /> },
      { path: 'sign-lexicon', element: <SignLexicon /> },
      { path: 'review', element: <ContentReview /> },
      { path: 'ai-providers', element: <AiProviders /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
