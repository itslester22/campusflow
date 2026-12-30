import { CommunityShell } from './CommunityShell'
import { ActivityTracker } from '../ActivityTracker'

/**
 * One shell for the whole app. Management mode is not a separate
 * layout — it is the same community screen with the manage tabs added
 * to the left rail (see CommunityShell).
 */
export function AppLayout() {
  return (
    <>
      <ActivityTracker />
      <CommunityShell />
    </>
  )
}
