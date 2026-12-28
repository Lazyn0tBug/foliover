import { useEffect, useState } from 'react';
import { getProject, type ProjectDetail } from '../../../api/projects.ts';
import { errorMessage } from '../../../lib/errors.ts';

/** 项目详情页的数据：读项目（含环节、活动、成员）。当前环节由推出得到，不在页面上切换。 */
export function useProjectDetail(projectId: string) {
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getProject(projectId));
    } catch (err) {
      setError(errorMessage(err, '加载项目失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [projectId]);

  return { data, loading, error, reload };
}
