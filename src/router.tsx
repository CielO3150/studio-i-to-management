import { createBrowserRouter, Navigate, useLocation, useParams, useRouteError } from 'react-router'
import { Layout } from './components/Layout'
import { Button } from './components/ui'
import { Board } from './pages/Board'
import { Home } from './pages/Home'
import { MemberPage, Members } from './pages/Members'
import { ActivityPage, CalendarPage, NotFound, Notifications, Settings } from './pages/Misc'
import { DocImport } from './pages/Import'
import { Notes } from './pages/Notes'
import { ProjectActivity, ProjectCalendar, ProjectDependencies, ProjectHome, Projects, ProjectScope, ProjectTodo } from './pages/Projects'
import { ProposalEdit, ProposalPage, Proposals } from './pages/Proposals'
import { SpecEdit, SpecPage, Specs } from './pages/Specs'
import { SurveyEdit, SurveyPage, Surveys } from './pages/Surveys'
import { TaskPage, Tasks } from './pages/Tasks'
import { View } from './pages/View'

function Crash() {
  console.error(useRouteError())
  return <main className="mx-auto max-w-md space-y-4 p-8"><h1 className="text-lg font-bold">画面を表示できませんでした</h1><p>読み込み直しても直らない場合は、代表者に知らせてください。</p><Button variant="primary" onClick={() => location.reload()}>読み込み直す</Button></main>
}

/** 分野ごとに分かれていた頃のURLを、絞り込んだToDoに読み替える */
function OldTodo() {
  const { projectId, fieldId } = useParams()
  const params = new URLSearchParams(useLocation().search)
  params.set('field', fieldId!)
  return <Navigate replace to={`/projects/${projectId}/todo?${params}`} />
}

export const router = createBrowserRouter([
  {
    element: <Layout />, errorElement: <Crash />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/projects', element: <Projects /> },
      {
        path: '/projects/:projectId', element: <ProjectScope />,
        children: [
          { index: true, element: <ProjectHome /> },
          { path: 'todo', element: <ProjectTodo /> },
          { path: 'todo/:fieldId', element: <OldTodo /> },
          { path: 'dependencies', element: <ProjectDependencies /> },
          { path: 'calendar', element: <ProjectCalendar /> },
          { path: 'specs', element: <Specs /> },
          { path: 'specs/new', element: <SpecEdit key="new" /> },
          { path: 'specs/:specId', element: <SpecPage /> },
          { path: 'specs/:specId/edit', element: <SpecEdit key="edit" /> },
          { path: 'proposals', element: <Proposals /> },
          { path: 'notes', element: <Notes /> },
          { path: 'board', element: <Board /> },
          { path: 'surveys', element: <Surveys /> },
          { path: 'surveys/new', element: <SurveyEdit key="new" /> },
          { path: 'surveys/:surveyId', element: <SurveyPage /> },
          { path: 'surveys/:surveyId/edit', element: <SurveyEdit key="edit" /> },
          { path: 'activity', element: <ProjectActivity /> },
        ],
      },
      { path: '/tasks', element: <Tasks /> },
      { path: '/tasks/:taskId', element: <TaskPage key="task" /> },
      { path: '/calendar', element: <CalendarPage /> },
      { path: '/proposals', element: <Proposals /> },
      { path: '/proposals/import', element: <DocImport /> },
      { path: '/proposals/new', element: <ProposalEdit key="new" /> },
      { path: '/proposals/:proposalId', element: <ProposalPage /> },
      { path: '/proposals/:proposalId/edit', element: <ProposalEdit key="edit" /> },
      { path: '/members', element: <Members /> },
      { path: '/members/:memberId', element: <MemberPage /> },
      { path: '/activity', element: <ActivityPage /> },
      { path: '/notifications', element: <Notifications /> },
      { path: '/settings', element: <Settings /> },
      { path: '/view', element: <View /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])
