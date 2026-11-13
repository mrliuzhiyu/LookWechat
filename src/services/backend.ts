import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import {emptyAiDraft, type AiDraft, type ModelSettings, type SettingsInput, type AiSession, type AiTurn, type AiRequest, type AiResult, type AiEvent} from '../domain/ai';
import demo from '../../fixtures/demo.json';
import { exportContents } from '../domain/export';
import type { AccountOverview, Asset, Conversation, ContentRecord, DateBucket, ImportResult, Page, Probe, Query, RecordBatch, Stats, SyncStatus } from '../domain/types';
import { recordDay } from '../domain/dates';

export const desktop = isTauri();
export interface Backend {
  accounts():Promise<AccountOverview>;
  selectAccount(accountId:string):Promise<void>;
  aiSettings():Promise<ModelSettings>;
  aiSaveSettings(input:SettingsInput):Promise<ModelSettings>;
  aiTestConnection(runId:string,onStarted:()=>void):Promise<string>;
  aiSessions(trash?:boolean):Promise<AiSession[]>;
  aiWorkspace():Promise<string>;
  aiDraft(accountKey:string,sessionId:string):Promise<AiDraft>;
  aiSaveDraft(accountKey:string,sessionId:string,draft:AiDraft):Promise<void>;
  aiRenameSession(sessionId:string,title:string):Promise<void>;
  aiTrashSession(sessionId:string,restore:boolean):Promise<void>;
  aiTurns(sessionId:string):Promise<AiTurn[]>;
  aiRun(request:AiRequest,onEvent:(event:AiEvent)=>void):Promise<AiResult>;
  aiCancel(runId:string):Promise<void>;
  aiRecord(id:string):Promise<ContentRecord>;
  aiSourcePage(id:string,mode:'context'|'sources'):Promise<Page>;
  aiExport(sessionId:string,runId:string,artifactId:string):Promise<boolean>;
  readDocument(id:string,childPath?:number[]):Promise<{data:string;extension:string}>;
  revealOriginal(id:string,childPath?:number[]):Promise<void>;
  dateBuckets(query:Query):Promise<DateBucket[]>;
  conversations(text: string): Promise<Conversation[]>;
  context(id: string): Promise<Page>;
  assetSources(id: string): Promise<Page>;
  prepareAsset(id: string,childPath?:number[],refresh?:boolean): Promise<Asset>;
  prepareMedia(id:string,token:string,childPath?:number[],refresh?:boolean):Promise<Asset>;
  cancelMedia(token:string):Promise<void>;
  openOriginal(id: string,childPath?:number[]): Promise<void>;
  autoSync(): Promise<SyncStatus>;
  openWechat(): Promise<void>;
  query(query: Query): Promise<Page>;
  stats(): Promise<Stats>;
  setSaved(id: string, saved: boolean): Promise<void>;
  importDemo(): Promise<ImportResult>;
  importFile(accountId: string): Promise<ImportResult | null>;
  probe(): Promise<Probe>;
  export(query: Query, format: 'json' | 'markdown'): Promise<boolean>;
  openUrl(url: string): Promise<void>;
}

/** Browser mode contains only authored demo data, isolated from the desktop database. */
let previewRecords: ContentRecord[] = [];
export function matches(row: ContentRecord, query: Query): boolean {
  const needle = query.text.trim().toLocaleLowerCase();
  return (!needle || `${row.record.title}\n${row.record.text}\n${row.record.url ?? ''}\n${row.record.conversation_name}\n${row.record.details?.sender ?? ''}`.toLocaleLowerCase().includes(needle))
    && (!query.kind || row.record.kind === query.kind)
    && (!query.source || row.source === query.source)
    && (!query.category || (row.record.details?.category ?? 'unknown') === query.category)
    && (!query.saved_only || row.saved || !!row.record.details?.source_saved)
    && (!query.origin || (row.record.details?.origin ?? 'chat') === query.origin)
    && (!query.account_id || row.account_id === query.account_id)
    && (!query.conversation_id || row.record.conversation_id === query.conversation_id)
    && (!query.unknown_time || row.record.details?.timestamp_known===false)
    && ((!query.date_from && !query.date_until) || row.record.details?.timestamp_known!==false)
    && (!query.date_from || Date.parse(row.record.occurred_at)>=Date.parse(query.date_from))
    && (!query.date_until || Date.parse(row.record.occurred_at)<Date.parse(query.date_until))
    && (query.view !== 'materials' || ['file','image','video','audio','link'].includes(row.record.kind) || row.saved || ['favorite','moments'].includes(row.record.details?.origin ?? ''));
}
function previewRows(query:Query):ContentRecord[] {
  const scope={...query,date_from:'',date_until:'',unknown_time:false};
  let rows=previewRecords.filter(r=>matches(r,scope)).sort((a,b)=>Date.parse(b.record.occurred_at)-Date.parse(a.record.occurred_at) || a.id.localeCompare(b.id));
  if(query.view==='materials'){
    const seen=new Set<string>();
    rows=rows.filter(row=>{const key=row.record.details?.asset_key;const identity=key ? JSON.stringify([row.source,row.account_id,key]) : row.id;if(seen.has(identity))return false;seen.add(identity);return true;});
  }
  return rows.filter(row=>matches(row,query));
}
const preview: Backend = {
  async accounts(){return {accounts:[],selected:null,live_account:null,detection_error:null};},
  async selectAccount(){throw new Error('请在桌面应用中切换微信账号资料库');},
  async aiSettings(){return {base_url:'https://api.openai.com/v1',model:'',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:false};},
  async aiSaveSettings(){throw new Error('请在 LookWechat 桌面应用中配置模型；网页预览不保存密钥');},
  async aiTestConnection(){throw new Error('请在桌面应用中测试模型连接');},
  async aiSessions(){return [];},
  async aiWorkspace(){return '';},
  async aiDraft(){return emptyAiDraft();},
  async aiSaveDraft(){},
  async aiRenameSession(){throw new Error('请在桌面应用中管理对话');},
  async aiTrashSession(){throw new Error('请在桌面应用中管理对话');},
  async aiTurns(){return [];},
  async aiRun(){throw new Error('网页预览不读取微信或调用模型，请打开桌面应用');},
  async aiCancel(){},
  async aiRecord(){throw new Error('请在桌面应用中查看真实聊天来源');},
  async aiSourcePage(){throw new Error('请在桌面应用中查看真实聊天来源');},
  async aiExport(){throw new Error('请在桌面应用中保存任务文件');},
  async readDocument(){throw new Error('示例未包含文档原件');},
  async revealOriginal(){throw new Error('请在桌面应用中查看本地文件');},
  async dateBuckets(query) {
    if(query.view==='chats' && (!query.account_id || !query.conversation_id))return [];
    const counts=new Map<string,number>();
    for(const row of previewRows({...query,date_from:'',date_until:'',unknown_time:false})) {
      const day=recordDay(row);counts.set(day,(counts.get(day) ?? 0)+1);
    }
    return [...counts].sort(([a],[b])=>b.localeCompare(a)).map(([day,count])=>({day,count}));
  },
  async conversations(text) {
    const rows = previewRecords.filter(r => (r.record.details?.origin ?? 'chat') === 'chat');
    return [...new Set(rows.map(r => r.record.conversation_id))].map(id => {
      const messages = rows.filter(r => r.record.conversation_id === id).sort((a,b) => b.record.occurred_at.localeCompare(a.record.occurred_at));
      const r = messages[0];
      return { account_id: r.account_id, conversation_id: id, name: r.record.conversation_name,
        last_at: r.record.occurred_at, preview: r.record.text, count: messages.length, category: r.record.details?.category ?? 'unknown', avatar_path: r.record.details?.avatar_path };
    }).filter(c => !text || rows.some(r => r.record.conversation_id === c.conversation_id && `${r.record.title} ${r.record.text} ${c.name}`.toLowerCase().includes(text.toLowerCase())));
  },
  async context(id) {
    const anchor = previewRecords.find(r => r.id === id);
    const records = previewRecords.filter(r => anchor && r.account_id === anchor.account_id && r.record.conversation_id === anchor.record.conversation_id).sort((a,b) => a.record.occurred_at.localeCompare(b.record.occurred_at));
    return { records, total: records.length };
  },
  async assetSources(id) { const records = previewRecords.filter(r => r.id === id); return {records,total: records.length}; },
  async prepareAsset() { throw new Error('示例未包含原件，请在桌面应用查看真实附件'); },
  async prepareMedia() { throw new Error('示例未包含媒体原件'); },
  async cancelMedia() {},
  async openOriginal() { throw new Error('示例未包含原件，请在桌面应用查看真实附件'); },
  async autoSync() { await preview.importDemo(); return { state: 'preview', message: '网页预览 · 示例内容', inserted: 0, scanned: 0, unavailable: 0, has_more: false }; },
  async openWechat() { throw new Error('请在 LookWechat 桌面应用中打开微信'); },
  async openUrl(url) {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('仅支持 HTTP 或 HTTPS 网页');
    window.open(parsed.href, '_blank', 'noopener,noreferrer');
  },
  async query(query) {
    const filtered = previewRows(query);
    const before=Date.parse(query.before_at ?? '');
    const rows=query.before_id ? filtered.filter(r=>Date.parse(r.record.occurred_at)<before || (Date.parse(r.record.occurred_at)===before && r.id>query.before_id!)) : filtered;
    return { records: rows.slice(query.offset, query.offset + query.limit), total: filtered.length };
  },
  async stats() {
    return { total: previewRecords.length, saved: previewRecords.filter(r => r.saved).length, wechat: 0, demo: previewRecords.length };
  },
  async setSaved(id, saved) { previewRecords = previewRecords.map(r => r.id === id ? { ...r, saved } : r); },
  async importDemo() {
    const batch = demo as RecordBatch;
    let inserted = 0;
    for (const r of batch.records) {
      if (!previewRecords.some(old => old.id === r.source_id)) {
        previewRecords.push({ id: r.source_id, source: batch.source, account_id: batch.account_id,
          stream_id: batch.stream_id, saved: r.saved ?? false, record: r });
        inserted++;
      }
    }
    return { inserted, duplicates: batch.records.length - inserted };
  },
  async importFile() { throw new Error('请在 LookWechat 桌面应用中导入本地文件。'); },
  async probe() { return { platform: 'Browser', running: false, version: null, live_supported: false,
    message: '网页预览只展示人工编写的示例，不读取微信，也不保存实际消息。' }; },
  async export(query, format) {
    const rows = previewRows(query);
    const blob = new Blob([exportContents(rows, format)], { type: format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `LookWechat-export.${format === 'json' ? 'json' : 'md'}`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
};
export const backend: Backend = desktop ? {
  accounts:()=>invoke('library_accounts'),
  selectAccount:accountId=>invoke('select_library_account',{accountId}),
  aiSettings:()=>invoke('ai_settings'),
  aiSaveSettings:input=>invoke('ai_save_settings',{input}),
  aiTestConnection:(runId,onStarted)=>{const events=new Channel<null>();events.onmessage=onStarted;return invoke('ai_test_connection',{runId,events});},
  aiSessions:trash=>invoke('ai_sessions',{trash:!!trash}),
  aiWorkspace:()=>invoke('ai_workspace'),
  aiDraft:(accountKey,sessionId)=>invoke('ai_draft',{accountKey,sessionId}),
  aiSaveDraft:(accountKey,sessionId,draft)=>invoke('ai_save_draft',{accountKey,sessionId,draft}),
  aiRenameSession:(sessionId,title)=>invoke('ai_rename_session',{sessionId,title}),
  aiTrashSession:(sessionId,restore)=>invoke('ai_trash_session',{sessionId,restore}),
  aiTurns:sessionId=>invoke('ai_turns',{sessionId}),
  aiRun:(request,onEvent)=>{const events=new Channel<AiEvent>();events.onmessage=onEvent;return invoke('ai_run',{...request,events});},
  aiCancel:runId=>invoke('ai_cancel',{runId}),
  aiRecord:id=>invoke('ai_record',{id}),
  aiSourcePage:(id,mode)=>invoke('ai_source_page',{id,mode}),
  aiExport:(sessionId,runId,artifactId)=>invoke('ai_export',{sessionId,runId,artifactId}),
  readDocument:(id,childPath)=>invoke('read_document',{id,childPath}),
  revealOriginal:(id,childPath)=>invoke('reveal_original',{id,childPath}),
  dateBuckets:query=>invoke('date_buckets',{query}),
  conversations: text => invoke('list_conversations', { text }),
  context: id => invoke('record_context', { id }),
  assetSources: id => invoke('asset_sources', { id }),
  prepareAsset: (id,childPath,refresh) => invoke('prepare_asset', { id,childPath,refresh }),
  prepareMedia: (id,token,childPath,refresh) => invoke('prepare_media',{id,token,childPath,refresh}),
  cancelMedia: token => invoke('cancel_media',{token}),
  openOriginal: (id,childPath) => invoke('open_original', { id,childPath }),
  autoSync: () => invoke('auto_sync'),
  openWechat: () => invoke('open_wechat'),
  query: query => invoke('query_records', { query }),
  stats: () => invoke('get_stats'),
  setSaved: (id, saved) => invoke('set_saved', { id, saved }),
  importDemo: () => invoke('import_demo'),
  importFile: accountId => invoke('import_file', { accountId }),
  probe: () => invoke('probe_wechat'),
  export: (query, format) => invoke('export_records', { query, format }),
  openUrl: url => invoke('open_url', { url }),
} : preview;
