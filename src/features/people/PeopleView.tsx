import { UsersAdminTab } from '../admin/console/UsersAdminTab.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';

/** 人员与角色（业务管理员）：维护人员库与领导、专家角色；业务管理员由系统管理员授权。 */
export function PeopleView() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="人员与角色"
        description="维护人员的部门、行业与职级，以及领导、专家角色。业务管理员由系统管理员授权；账号的启用、停用与重置口令也由系统管理员处理。"
      />
      <UsersAdminTab />
    </div>
  );
}
