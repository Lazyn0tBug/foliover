/**
 * exceljs 4.4.0 依赖的 unzipper、glob、uuid 有已知漏洞，package.json 用 overrides 升到修复版本
 * （unzipper 0.12、glob 15、uuid 11），版本都跨了大版本，超出 exceljs 声明的范围。
 * 本系统自己只用 xlsx.load / xlsx.writeBuffer（走 JSZip），碰不到这三个包；
 * 这里专门走一遍用到它们的路径，确认升版后 exceljs 仍能正常工作，以后再调 overrides 时有据可查：
 * - 流式写出（archiver，其 archiver-utils 引用 glob）；
 * - 流式读入（unzipper.Parse）；
 * - 带扩展条件格式的工作表写出（uuid 生成随机 x14 编号）。
 */
import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';

function collect(stream: PassThrough): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (c: Buffer) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

describe('exceljs with overridden dependencies', () => {
  test('streaming writer and streaming reader round-trip rows', async () => {
    const out = new PassThrough();
    const done = collect(out);
    // 用内联字符串：流式写出时 sharedStrings.xml 排在工作表之后，读取端要先把工作表暂存到临时文件、
    // 读完共享字符串再回头解析；这条暂存路径在 Windows 上会把单元格读成 { sharedString: n }。
    // 本系统不用流式读取，这里只验证压缩包的写出与解包，不依赖那条路径。
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useSharedStrings: false });
    const sheet = writer.addWorksheet('评分');
    sheet.addRow(['评估项', '得分']).commit();
    sheet.addRow(['架构合理性', 8.5]).commit();
    sheet.commit();
    await writer.commit();
    const buffer = await done;

    const input = new PassThrough();
    input.end(buffer);
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(input, {
      sharedStrings: 'cache',
      worksheets: 'emit',
    });
    const rows: unknown[][] = [];
    for await (const ws of reader) {
      for await (const row of ws) {
        rows.push((row.values as unknown[]).slice(1));
      }
    }
    expect(rows).toEqual([
      ['评估项', '得分'],
      ['架构合理性', 8.5],
    ]);
  });

  test('extended conditional formatting gets a uuid id and loads back', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.getCell('A1').value = 5;
    ws.addConditionalFormatting({
      ref: 'A1:A3',
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          gradient: false,
          minLength: 0,
          maxLength: 100,
          cfvo: [{ type: 'min' }, { type: 'max' }],
          color: { argb: 'FF638EC6' },
        },
      ],
    } as unknown as ExcelJS.ConditionalFormattingOptions);
    const buffer = await wb.xlsx.writeBuffer();

    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(buffer);
    const sheet = loaded.getWorksheet('S') as unknown as {
      getCell(ref: string): { value: unknown };
      conditionalFormattings: Array<{ rules: Array<{ x14Id?: string }> }>;
    };
    expect(sheet.getCell('A1').value).toBe(5);
    // x14 扩展规则的编号由 uuid 随机生成，形如 {XXXXXXXX-XXXX-4XXX-XXXX-XXXXXXXXXXXX}
    expect(sheet.conditionalFormattings[0]?.rules[0]?.x14Id).toMatch(
      /^\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[0-9A-F]{4}-[0-9A-F]{12}\}$/,
    );
  });
});
