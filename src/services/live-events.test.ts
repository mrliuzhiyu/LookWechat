import {expect,it,vi} from 'vitest';
const fake=vi.hoisted(()=>({receive:()=>{},stop:vi.fn(),refresh:vi.fn<()=>Promise<void>>()}));
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async(_name:string,callback:()=>void)=>{fake.receive=callback;return fake.stop;})}));
vi.mock('./backend',()=>({desktop:true}));
vi.mock('../stores/library',()=>({useLibrary:{getState:()=>({refresh:fake.refresh})}}));
import {subscribeLibraryUpdates} from './live-events';
it('keeps a trailing refresh for changes arriving during an in-flight read',async()=>{
  vi.useFakeTimers();let release!:()=>void;
  fake.refresh.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;})).mockResolvedValue(undefined);
  const stop=subscribeLibraryUpdates();await Promise.resolve();
  fake.receive();await vi.advanceTimersByTimeAsync(250);expect(fake.refresh).toHaveBeenCalledTimes(1);
  fake.receive();release();await vi.advanceTimersByTimeAsync(250);expect(fake.refresh).toHaveBeenCalledTimes(2);
  stop();expect(fake.stop).toHaveBeenCalledOnce();vi.useRealTimers();
});
