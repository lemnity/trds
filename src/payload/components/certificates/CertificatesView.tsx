import type { AdminViewServerProps } from 'payload'

import { hasRole } from '../../access/roles'
import {
  CERTIFICATE_REFUND_REQUEST_ROLES,
  CERTIFICATES_ROLES,
  CERTIFICATES_VIEW_ROLES,
} from '../../endpoints/certificates'
import { AdminPage } from '../AdminPage'
import { CertificatesAdmin } from './CertificatesAdmin'

/**
 * Подарочные сертификаты /admin/certificates (T-066). Данные и права — REST /api/cms/certificates;
 * флаги ниже только прячут кнопки (кассир видит список и регистрирует заявление на возврат).
 */
export function CertificatesView(props: AdminViewServerProps) {
  const { req } = props.initPageResult
  const canManage = hasRole(req, CERTIFICATES_ROLES)
  const canRequestRefund = hasRole(req, CERTIFICATE_REFUND_REQUEST_ROLES)
  return (
    <AdminPage
      props={props}
      roles={CERTIFICATES_VIEW_ROLES}
      path="/certificates"
      title="Подарочные сертификаты"
      description="Выпуск сертификатов, их статусы и возврат остатка по заявлению владельца."
    >
      {({ apiUrl }) => (
        <CertificatesAdmin
          apiUrl={`${apiUrl}/cms/certificates`}
          canManage={canManage}
          canRequestRefund={canRequestRefund}
        />
      )}
    </AdminPage>
  )
}
