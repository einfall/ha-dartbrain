import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {FrameInfo} from '../../src/client/vision/visionRuntime';
import {freshCalibrationFrame} from '../../src/client/hooks/useRemoteCameraRuntime';

beforeEach(()=>vi.useFakeTimers());
afterEach(()=>vi.useRealTimers());
const observation=()=>({keypoints:[],result:null,ms:1,accelerator:'cpu',preprocessMode:'cpu'} as FrameInfo);

it('waits out a previous scan and obtains a fresh calibration observation rather than reusing pre-zoom pixels',async()=>{
 let busy=true;const old=observation(),next=observation();let frame=old;
 const runtime={get inferenceBusy(){return busy;},setKeepInputFrame:vi.fn(),infer:vi.fn(async()=>{frame=next;return [];})};
 const task=freshCalibrationFrame(runtime,()=>frame,()=>true,1000);
 await vi.advanceTimersByTimeAsync(40);expect(runtime.infer).not.toHaveBeenCalled();
 busy=false;await vi.advanceTimersByTimeAsync(20);
 expect(await task).toBe(next);
 expect(runtime.setKeepInputFrame.mock.calls).toEqual([[false],[true]]);
 expect(runtime.infer).toHaveBeenCalledWith('remote-calibration');
});
it('rejects a skipped/no-output inference instead of attaching old keypoints to a calibration picture',async()=>{
 const frame=observation();
 const runtime={inferenceBusy:false,setKeepInputFrame:vi.fn(),infer:vi.fn(async()=>[])};
 await expect(freshCalibrationFrame(runtime,()=>frame,()=>true)).rejects.toThrow(/kein neues Kalibrierungsbild/);
});
it('bounds both a busy interpreter and a stalled calibration inference',async()=>{
 const busy={inferenceBusy:true,setKeepInputFrame:vi.fn(),infer:vi.fn(async()=>[])};
 const waiting=freshCalibrationFrame(busy,()=>observation(),()=>true,50);
 const waitFailure=expect(waiting).rejects.toThrow(/ausgelastet/);
 await vi.advanceTimersByTimeAsync(60);await waitFailure;expect(busy.infer).not.toHaveBeenCalled();
 const stalled={inferenceBusy:false,setKeepInputFrame:vi.fn(),infer:vi.fn(()=>new Promise<[]>(()=>{}))};
 const running=freshCalibrationFrame(stalled,()=>observation(),()=>true,50);
 const runningFailure=expect(running).rejects.toThrow(/kein neues Kalibrierungsbild/);
 await vi.advanceTimersByTimeAsync(50);await runningFailure;
});
it('does not start another scan after selection/connection is revoked while waiting',async()=>{
 let current=true;
 const runtime={inferenceBusy:true,setKeepInputFrame:vi.fn(),infer:vi.fn(async()=>[])};
 const task=freshCalibrationFrame(runtime,()=>observation(),()=>current,1000);
 const failure=expect(task).rejects.toThrow(/Kamera hat sich geändert/);
 current=false;await vi.advanceTimersByTimeAsync(20);await failure;
 expect(runtime.infer).not.toHaveBeenCalled();expect(runtime.setKeepInputFrame).not.toHaveBeenCalled();
});
