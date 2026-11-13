import { create } from 'zustand';
import { emptyStats, type Conversation, type Page, type Query, type Stats, type View } from '../domain/types';
import { backend } from '../services/backend';
import { dateRange } from '../domain/dates';
import {beforeMessage,mergeMessages,compareRecords,feedKey,mergeFeed} from '../domain/message-pages';

type Collection = 'all' | 'saved' | 'wechat' | 'demo';
interface Library {
  accountId:string;setAccount(accountId:string):void;
  revision:number;
  period:string; setPeriod(value:string):void;
  category: string; setCategory(category: string): void;
  view: View; origin: string; conversation: Conversation | null; conversations: Conversation[]; conversationCounts: Record<string,number>;
  setView(view: View): void; setOrigin(origin: string): void; setConversation(conversation: Conversation): void;
  collection: Collection; search: string; kind: string; offset: number;
  page: Page; stats: Stats; selected: string | null; loading: boolean;
  error: string | null;
  loadingOlder:boolean; historyError:string | null; historyDone:boolean; loadOlder():Promise<void>;
  loadingMore:boolean; moreError:string | null; feedDone:boolean; loadMore():Promise<void>;
  setCollection(value: Collection): void; setSearch(value: string): void; setKind(value: string): void;
  setOffset(value: number): void; select(id: string | null): void; refresh(background?: boolean): Promise<void>;
}
let requestVersion = 0;
export function queryFor(state: Pick<Library, 'collection' | 'search' | 'kind' | 'offset'> & Partial<Pick<Library, 'accountId' | 'view' | 'origin' | 'conversation' | 'category' | 'period'>>): Query {
  return { ...dateRange(state.period ?? ''), text: state.search, kind: state.kind, source: ['wechat', 'demo'].includes(state.collection) ? state.collection : '',
    saved_only: state.view === 'saved' || state.collection === 'saved', offset: state.offset, limit: 60,
    view: state.view, origin: state.view === 'chats' ? 'chat' : state.origin, category: state.category,
    account_id: state.accountId || (state.view === 'chats' ? state.conversation?.account_id ?? '' : ''),
    conversation_id: state.view === 'chats' ? state.conversation?.conversation_id ?? '' : '' };
}
export function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
export const useLibrary = create<Library>((set, get) => {
  let pending: { revision:number; promise:Promise<void> } | null = null;
  let historyPending: {revision:number;promise:Promise<void>} | null=null;
  let morePending: {revision:number;promise:Promise<void>} | null=null;
  const change=(patch:Partial<Library>)=>{requestVersion++;set({loading:true,error:null,loadingOlder:false,historyError:null,historyDone:false,loadingMore:false,moreError:null,feedDone:false,page:{records:[],total:0},...patch,revision:get().revision+1});};
  return ({
  accountId:'',setAccount:accountId=>change({accountId,conversation:null,conversations:[],conversationCounts:{},stats:emptyStats,selected:null,search:'',kind:'',origin:'',period:'',offset:0,category:get().view==='chats'?'private':''}),
  revision:0, period:'', setPeriod:period=>change({period,offset:0,selected:null,page:{records:[],total:0}}),
  category: 'private', setCategory: category => change({ category, period:'', offset: 0, conversation: null, conversations:[], loading:true, selected: null, page: {records:[],total:0} }),
  view: 'chats', origin: '', conversation: null, conversations: [], conversationCounts: {},
  setView: view => change({ view, period:'', collection: 'all', offset: 0, selected: null, kind: '', search:'', origin: '', category: view==='chats' ? 'private' : '', conversation: null, page:{records:[],total:0} }),
  setOrigin: origin => change({ origin, offset: 0, selected: null }),
  setConversation: conversation => change({ conversation, period:'', offset: 0, selected: null, page:{records:[],total:0} }),
  collection: 'all', search: '', kind: '', offset: 0,
  page: { records: [], total: 0 }, stats: emptyStats, selected: null, loading: false, error: null,
  loadingOlder:false, historyError:null, historyDone:false,
  loadingMore:false,moreError:null,feedDone:false,
  loadMore() {
    const revision=get().revision;
    if(morePending?.revision===revision)return morePending.promise;
    if(get().view==='chats' || get().loading || get().feedDone || !get().page.records.length)return Promise.resolve();
    const waitForRefresh=pending?.revision===revision ? pending.promise : null;
    set({loadingMore:true,moreError:null});
    const promise=(async()=>{
      try {
        if(waitForRefresh)await waitForRefresh;
        if(get().revision!==revision || get().feedDone)return;
        const state=get(),last=state.page.records.at(-1);
        if(!last)return;
        const query=beforeMessage(queryFor(state),last);
        const next=await backend.query(query);
        if(get().revision!==revision)return;
        const records=mergeFeed(get().page.records,next.records,state.view);
        set({page:{records,total:next.total},feedDone:next.records.length<query.limit || records.length>=next.total});
      } catch(error) {if(get().revision===revision)set({moreError:errorMessage(error)});}
      finally {if(get().revision===revision)set({loadingMore:false});}
    })();
    morePending={revision,promise};
    void promise.finally(()=>{if(morePending?.promise===promise)morePending=null;});
    return promise;
  },
  loadOlder() {
    const state=get(),revision=state.revision;
    if(historyPending?.revision===revision)return historyPending.promise;
    const last=state.page.records.at(-1);
    if(state.view!=='chats' || !state.conversation || state.loading || state.historyDone || !last || state.page.records.length>=state.page.total)return Promise.resolve();
    set({loadingOlder:true,historyError:null});
    const query=beforeMessage(queryFor(state),last);
    const promise=(async()=>{
      try {
        const older=await backend.query(query);
        if(get().revision!==revision)return;
        const current=get().page;
        set({page:{records:mergeMessages(current.records,older.records),total:Math.max(current.total,older.total)},historyDone:older.records.length<query.limit});
      } catch(error) {if(get().revision===revision)set({historyError:errorMessage(error)});}
      finally {if(get().revision===revision)set({loadingOlder:false});}
    })();
    historyPending={revision,promise};
    void promise.finally(()=>{if(historyPending?.promise===promise)historyPending=null;});
    return promise;
  },
  setCollection: collection => change({ collection, offset: 0, selected: null }),
  setSearch: search => change({ search, offset: 0 }), setKind: kind => change({ kind, period:'', offset: 0, selected: null }),
  setOffset: offset => change({ offset }), select: selected => set({ selected }),
  refresh(background=false) {
    if(pending?.revision===get().revision)return pending.promise;
    // Background polling must not cancel a user's new selection or debounce.
    if(background && get().loading)return Promise.resolve();
    const request = ++requestVersion;
    if(!background)set({ loading: true, error: null });
    const revision=get().revision;
    // Serialize feed loads with refreshes so an older response cannot resurrect
    // removed cards or overwrite freshly restored media metadata.
    const waitForMore=get().view!=='chats' && morePending?.revision===revision ? morePending.promise : null;
    const promise=(async()=>{
    try {
      if(waitForMore)await waitForMore;
      if(request!==requestVersion)return;
      if (get().view === 'chats') {
        const all = (await backend.conversations(get().search)).filter(c=>!get().accountId || c.account_id===get().accountId);
        const conversationCounts: Record<string,number>={'':all.length};
        for(const c of all)conversationCounts[c.category ?? 'unknown']=(conversationCounts[c.category ?? 'unknown'] ?? 0)+1;
        const conversations = all.filter(c => !get().category || (c.category ?? 'unknown') === get().category);
        if (request !== requestVersion) return;
        const conversation = conversations.find(c => c.account_id === get().conversation?.account_id && c.conversation_id === get().conversation?.conversation_id) ?? conversations[0] ?? null;
        set({ conversations, conversation, conversationCounts });
      }
      const scope=queryFor(get());
      const previousFeed=get().view!=='chats' ? get().page.records : [];
      const boundary=previousFeed.at(-1);
      let [page, stats] = await Promise.all([get().view==='chats' && !get().conversation ? Promise.resolve({records:[],total:0}) : backend.query(scope), backend.stats()]);
      if (request !== requestVersion) return;
      if(get().view!=='chats' && boundary){
        // Reconcile the entire opened range: additions, removals, updated
        // representatives and media state. Each request remains bounded to 60.
        let batch=page.records;
        while(batch.length===scope.limit && compareRecords(batch.at(-1)!,boundary)<0){
          const next=await backend.query(beforeMessage(scope,batch.at(-1)!));
          if(request!==requestVersion)return;
          if(!next.records.length)break;
          if(compareRecords(next.records.at(-1)!,batch.at(-1)!)<=0)throw new Error('内容位置已变化，请稍后重试');
          page={records:mergeFeed(page.records,next.records,scope.view),total:next.total};
          batch=next.records;
        }
        page={...page,records:page.records.filter((row,index)=>index<scope.limit || compareRecords(row,boundary)<=0)};
      }
      if(get().view==='chats' && page.records.length){
        const previous=get().page.records.filter(row=>row.account_id===scope.account_id && row.record.conversation_id===scope.conversation_id);
        const known=new Set(previous.map(row=>row.id));
        // If more than a page arrived during a pause, bridge the gap before merging.
        let batch=page.records;
        while(previous.length && batch.length===scope.limit && !batch.some(row=>known.has(row.id)) && Date.parse(batch.at(-1)!.record.occurred_at)>=Date.parse(previous[0].record.occurred_at)) {
          const next=await backend.query(beforeMessage(scope,batch.at(-1)!));
          if(request!==requestVersion)return;
          if(!next.records.length || next.records.at(-1)?.id===batch.at(-1)?.id)break;
          page={records:mergeMessages(page.records,next.records),total:Math.max(page.total,next.total)};
          batch=next.records;
        }
        // History requests may have completed during this refresh; merge current rows.
        const current=get().page.records.filter(row=>row.account_id===scope.account_id && row.record.conversation_id===scope.conversation_id);
        page={...page,records:mergeMessages(current,page.records)};
      }
      const oldSelected=get().page.records.find(r=>r.id===get().selected);
      const selected = page.records.find(r=>r.id===get().selected || (oldSelected && feedKey(r,scope.view)===feedKey(oldSelected,scope.view)))?.id ?? page.records[0]?.id ?? null;
      set({ page, stats, selected, loading: false,feedDone:get().view!=='chats' ? page.records.length>=page.total : get().feedDone,historyDone:get().view==='chats' ? page.records.length>=page.total : get().historyDone });
    } catch (error) {
      if (request === requestVersion) set({ error: errorMessage(error), loading: false });
    }
    })();
    pending={revision,promise};
    void promise.finally(()=>{if(pending?.promise===promise)pending=null;});
    return promise;
  },
});
});
