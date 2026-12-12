import { createBrowserRouter, Navigate, useLocation, useParams } from 'react-router';
import { AppShell } from './AppShell';
import { RouteError } from './RouteError';
import { Home } from '../routes/Home';
import { About } from '../routes/About';
import { AccessibilityPage } from '../routes/AccessibilityPage';
import { M3ShowcasePage } from '../routes/M3ShowcasePage';
import { NotFound } from '../routes/NotFound';
import { ProfilePage } from '../routes/ProfilePage';
import { ProgressPage } from '../routes/ProgressPage';
import { JoinClass } from '../routes/classroom/JoinClass';
import { PagesView } from '../routes/student/PagesView';
import { DocumentsPage } from '../routes/student/DocumentsPage';
import { PathwaysPage } from '../routes/pathways/PathwaysPage';
import { PathwayHub } from '../routes/pathways/PathwayHub';
import { StudentHome } from '../routes/student/StudentHome';
import { ChapterView } from '../routes/student/ChapterView';
import { LiveCaptions } from '../routes/student/LiveCaptions';
import { QuizPage } from '../routes/student/QuizPage';
import { DiagramPage } from '../routes/student/DiagramPage';

/** Old addresses (P1–P6) still work: they redirect to the student-first routes. */
function Moved({ to }: { to: (params: Record<string, string | undefined>) => string }) {
  const { search, hash } = useLocation();
  return <Navigate replace to={`${to(useParams())}${search}${hash}`} />;
}

export const routes = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      {
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Home /> },
          { path: 'about', element: <About /> },
          { path: 'accessibility', element: <AccessibilityPage /> },
          { path: 'ui-showcase', element: <M3ShowcasePage /> },
          { path: 'classroom', element: <JoinClass /> },
          { path: 'classroom/:sessionId', element: <LiveCaptions /> },
          { path: 'learn', element: <StudentHome /> },
          { path: 'learn/documents', element: <DocumentsPage /> },
          { path: 'learn/:chapterId', element: <ChapterView /> },
          { path: 'learn/:chapterId/quiz', element: <QuizPage /> },
          { path: 'learn/:chapterId/pages', element: <PagesView /> },
          { path: 'learn/:chapterId/diagram/:diagramId', element: <DiagramPage /> },
          { path: 'pathways', element: <PathwaysPage /> },
          { path: 'pathways/:pathwayId', element: <PathwayHub /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'progress', element: <ProgressPage /> },
          { path: 'settings', element: <Navigate replace to="/profile" /> },
          { path: 'student', element: <Navigate replace to="/learn" /> },
          {
            path: 'student/chapter/:chapterId',
            element: <Moved to={(p) => `/learn/${p.chapterId ?? ''}`} />,
          },
          {
            path: 'student/chapter/:chapterId/quiz',
            element: <Moved to={(p) => `/learn/${p.chapterId ?? ''}/quiz`} />,
          },
          {
            path: 'student/chapter/:chapterId/diagram/:diagramId',
            element: (
              <Moved to={(p) => `/learn/${p.chapterId ?? ''}/diagram/${p.diagramId ?? ''}`} />
            ),
          },
          {
            path: 'student/live/:sessionId',
            element: <Moved to={(p) => `/classroom/${p.sessionId ?? ''}`} />,
          },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
