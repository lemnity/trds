import type { AdminViewServerProps } from 'payload'

import { REPERTOIRE_ROLES } from '../../endpoints/repertoire'
import { AdminPage } from '../AdminPage'
import { RepertoireAdmin } from './RepertoireAdmin'

/** Репертуар /admin/repertoire: галочки «показывать в репертуаре». Данные — /api/cms/repertoire. */
export function RepertoireView(props: AdminViewServerProps) {
  return (
    <AdminPage
      props={props}
      roles={REPERTOIRE_ROLES}
      path="/repertoire"
      title="Репертуар"
      description="Какие спектакли видны на странице «Репертуар» сайта. Галочка сохраняется сразу."
    >
      {({ apiUrl }) => <RepertoireAdmin apiUrl={`${apiUrl}/cms/repertoire`} />}
    </AdminPage>
  )
}
