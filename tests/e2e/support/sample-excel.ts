/**
 * 端到端测试用的评分表 Excel：计分、一票否决、阈值与意见项各有一行，作为 AI 编译的输入。
 */
import ExcelJS from 'exceljs';

export async function buildSampleHybridExcelBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('混合评审标准');
  ws.mergeCells('A1:E1');
  ws.getCell('A1').value = 'E2E 异构研发评审标准模板（Excel AI 编译输入）';
  ws.addRow(['评审维度', '评审细项', '类型说明', '分值或目标', '评估口径备注']);
  ws.addRow([
    '一、架构与工程',
    '核心模块分层与容灾设计',
    '数值打分',
    60,
    '评估架构解耦、无单点瓶颈（满分 60 分）',
  ]);
  ws.addRow([
    '一、架构与工程',
    '单元测试与契约说明',
    '数值打分',
    40,
    '评估接口契约完整性（满分 40 分）',
  ]);
  ws.addRow([
    '二、安全红线',
    '严禁硬编码密钥与越权访问（一票否决）',
    '一票否决 PASS_FAIL',
    '通过',
    '存在任何高危安全隐患直接否决',
  ]);
  ws.addRow([
    '二、安全红线',
    '核心接口 P99 响应耗时',
    '阈值比较 <= 200ms',
    '<= 200 ms',
    '压测 P99 须 <= 200 ms',
  ]);
  ws.addRow(['三、综合建议', '核心风险点与后续整改建议', '定性意见 TEXT', '-', '请专家记录风险项']);
  ws.getCell('B3').note = '请重点核查跨实例锁与数据库索引边界';
  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}
