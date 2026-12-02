import { signedIn } from '@/features/sales/Shell'
import { Telemarketing } from '@/features/sales/Telemarketing'

function CallLog() {
  return <Telemarketing view="log" />
}

export default signedIn(CallLog)
