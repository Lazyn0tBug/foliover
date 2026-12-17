import { useEffect, useState } from 'react';
import { getProject, updateProject, type ProjectDetail } from '../../../api/projects.ts';
import { errorMessage } from '../../../lib/errors.ts';

/** 项目详情页的数据读写：读项目（含阶段、活动、成员），切换当前阶段后重读。 */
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

  const switchStage = async (nextStageCode: string) => {
    setError(null);
    try {
      await updateProject(projectId, { currentStageCode: nextStageCode });
      await reload();
    } catch (err) {
      setError(errorMessage(err, '切换项目阶段失败'));
    }
  };

  return { data, loading, error, reload, switchStage };
}
