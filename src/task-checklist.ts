import type { PlanChecklistItem } from './types/pi';

const PDF_WORKBOOK_CHECKLIST: readonly PlanChecklistItem[] = [
  { title: '检查 PDF 结构和页面', status: 'pending' },
  { title: '提取各页表格内容', status: 'pending' },
  { title: '生成 Excel 文件', status: 'pending' },
  { title: '核对并交付结果', status: 'pending' },
];

export function previewPdfWorkbookChecklist(prompt: string): readonly PlanChecklistItem[] | undefined {
  const request = prompt.split(/\r?\n/).filter((line) => !/^\s*[@>]/.test(line)).join('\n');
  if (/(?:怎么|如何|什么方法|能不能|是否可以|流程图|教程|\bhow\s+(?:to|do|can)\b)/i.test(request)) return;
  const pdfToWorkbook = /\bpdf\b[^\n。！？!?]*?(?:转|提取|导出|整理|写入|生成|保存|\bto\b|\binto\b)[^\n。！？!?]*?(?:\bexcel\b|\bxlsx\b|工作簿|电子表格)/i;
  if (pdfToWorkbook.test(request)) return PDF_WORKBOOK_CHECKLIST;
}
