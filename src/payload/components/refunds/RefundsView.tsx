import type { AdminViewServerProps } from 'payload'

import { hasRole } from '../../access/roles'
import { AdminPage } from '../AdminPage'
import { CLAIM_DOCUMENTS_PURGE_ROLES } from './claimEndpoints'
import { REFUND_POLICY_ROLES, REFUNDS_ROLES } from './endpoints'
import { RefundClaimsQueue } from './RefundClaimsQueue'
import { RefundsPanel } from './RefundsPanel'

/** Возвраты /admin/refunds (T-053). Данные и права — REST /api/cms/refunds. */
export function RefundsView(props: AdminViewServerProps) {
  const canEditPolicy = hasRole(props.initPageResult.req, REFUND_POLICY_ROLES)
  const canPurgeDocuments = hasRole(props.initPageResult.req, CLAIM_DOCUMENTS_PURGE_ROLES)
  return (
    <AdminPage
      props={props}
      roles={REFUNDS_ROLES}
      path="/refunds"
      title="Возвраты"
      description="Заявки зрителей на возврат, возврат по номеру заказа и правила возврата."
    >
      {({ apiUrl }) => (
        <RefundsPanel
          apiUrl={`${apiUrl}/cms/refunds`}
          canEditPolicy={canEditPolicy}
          claims={
            <RefundClaimsQueue
              apiUrl={`${apiUrl}/cms/refund-claims`}
              canPurgeDocuments={canPurgeDocuments}
            />
          }
        />
      )}
    </AdminPage>
  )
}
