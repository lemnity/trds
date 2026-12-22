import type { AdminViewServerProps } from 'payload'

import { AUDIT_LOG_ROLES } from '../../endpoints/audit-log'
import { AdminPage } from '../AdminPage'
import { AuditLogAdmin } from './AuditLogAdmin'

/** Журнал действий /admin/audit-log. Данные и права — REST /api/cms/audit-log. */
export function AuditLogView(props: AdminViewServerProps) {
  return (
    <AdminPage
      props={props}
      roles={AUDIT_LOG_ROLES}
      path="/audit-log"
      title="Журнал действий"
      description="Кто, когда и что сделал в админке и на сайте. Только просмотр."
    >
      {({ apiUrl }) => <AuditLogAdmin apiUrl={`${apiUrl}/cms/audit-log`} />}
    </AdminPage>
  )
}
