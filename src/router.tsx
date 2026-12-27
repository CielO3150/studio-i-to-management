import { createBrowserRouter, useRouteError } from 'react-router'
import { Layout } from './components/Layout'
import { Button } from './components/ui'
import { Home } from './pages/Home'
import { MemberPage, Members } from './pages/Members'
import { ActivityPage, CalendarPage, NotFound, Notifications, Settings } from './pages/Misc'
import { ProjectActivity, ProjectCalendar, ProjectDependencies, ProjectHome, Projects, ProjectScope, ProjectTodo } from './pages/Projects'
import { ProposalEdit, ProposalPage, Proposals } from './pages/Proposals'
import { SpecEdit, SpecPage, Specs } from './pages/Specs'
import { TaskPage, Tasks } from './pages/Tasks'

function Crash() {
  console.error(useRouteError())
  return <main className="mx-auto max-w-md space-y-4 p-8"><h1 className="text-lg font-bold">画面を表示できませんでした</h1><p>読み込み直しても直らない場合は、代表者に知らせてください。</p><Button variant="primary" onClick={() => location.reload()}>読み込み直す</Button></main>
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
          { path: 'todo/:fieldId', element: <ProjectTodo /> },
          { path: 'dependencies', element: <ProjectDependencies /> },
          { path: 'calendar', element: <ProjectCalendar /> },
          { path: 'specs', element: <Specs /> },
          { path: 'specs/new', element: <SpecEdit key="new" /> },
          { path: 'specs/:specId', element: <SpecPage /> },
          { path: 'specs/:specId/edit', element: <SpecEdit key="edit" /> },
          { path: 'proposals', element: <Proposals /> },
          { path: 'activity', element: <ProjectActivity /> },
        ],
      },
      { path: '/tasks', element: <Tasks /> },
      { path: '/tasks/:taskId', element: <TaskPage key="task" /> },
      { path: '/calendar', element: <CalendarPage /> },
      { path: '/proposals', element: <Proposals /> },
      { path: '/proposals/new', element: <ProposalEdit key="new" /> },
      { path: '/proposals/:proposalId', element: <ProposalPage /> },
      { path: '/proposals/:proposalId/edit', element: <ProposalEdit key="edit" /> },
      { path: '/members', element: <Members /> },
      { path: '/members/:memberId', element: <MemberPage /> },
      { path: '/activity', element: <ActivityPage /> },
      { path: '/notifications', element: <Notifications /> },
      { path: '/settings', element: <Settings /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])
