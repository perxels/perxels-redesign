import { signedIn } from '@/features/sales/Shell'
import { Telemarketing } from '@/features/sales/Telemarketing'

function Performance() {
  return <Telemarketing view="team" />
}

export default signedIn(Performance)
