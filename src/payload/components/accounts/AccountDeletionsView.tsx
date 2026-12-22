import type { AdminViewServerProps } from 'payload'

import { ACCOUNT_DELETIONS_ROLES } from '../../endpoints/account-deletions'
import { AdminPage } from '../AdminPage'
import { AccountDeletionsAdmin } from './AccountDeletionsAdmin'

/** Удаление кабинетов /admin/account-deletions. Данные и права — REST /api/cms/account-deletions. */
export function AccountDeletionsView(props: AdminViewServerProps) {
  return (
    <AdminPage
      props={props}
      roles={ACCOUNT_DELETIONS_ROLES}
      path="/account-deletions"
      title="Удаление кабинетов"
      description="Покупатели, которые попросили удалить личный кабинет: удалите до указанной даты."
    >
      {({ apiUrl }) => <AccountDeletionsAdmin apiUrl={`${apiUrl}/cms/account-deletions`} />}
    </AdminPage>
  )
}
