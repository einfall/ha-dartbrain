import {CollectionModal as Modal} from './CollectionModal';
import { useState } from 'react';
import { Alert,Button,Group,NumberInput,Select,Stack,Text,TextInput } from '@mantine/core';
import type { CaptureGoal,CollectionSession } from '../../../shared/collection';
import { collectionAction } from './collectionApi';
import { errorText } from './settingsApi';

export function GoalFields({session,mode,setMode,count,setCount}:{session?:CollectionSession;mode:string;setMode:(mode:string)=>void;count:number|string;setCount:(value:number|string)=>void}) {
  return <>
    <Select label="Bildziel" value={mode} onChange={value=>setMode(value??'unlimited')} allowDeselect={false}
      data={[...(session?.goal&&session.goal.remaining>0?[{value:'remaining',label:`Offene ${session.goal.remaining} Kamerabilder sammeln`}]:[]),
        {value:'unlimited',label:'Ohne Limit'},{value:'additional',label:'Weitere Bilder sammeln'}]} />
    {mode==='additional'&&<NumberInput label="Weitere Bilder" min={1} max={1_000_000} value={count} onChange={setCount} />}
    <Text size="xs" c="dimmed">Das Ziel zählt neue Nachherbilder je Kamera. Vorherbilder und wiederholte Uploads zählen nicht. Bereits ausgelöste Perspektiven werden vollständig zugeordnet und können das Ziel überschreiten.</Text>
  </>;
}
export const selectedGoal=(mode:string,count:number|string):CaptureGoal=>mode==='additional'?{mode:'additional',count:Number(count)}:mode==='remaining'?{mode:'remaining'}:{mode:'unlimited'};

export function CollectionControls({session,onReview,onTraining}:{session?:CollectionSession;onReview?:()=>void;onTraining?:()=>void}) {
  const [dialog,setDialog]=useState<'new'|'resume'|null>(null);
  const [name,setName]=useState('');
  const [mode,setMode]=useState('unlimited');
  const [count,setCount]=useState<number|string>(50);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const open=(kind:'new'|'resume')=>{setName('');setError('');setMode(kind==='resume'&&session?.goal&&session.goal.remaining>0?'remaining':'unlimited');setDialog(kind);};
  async function perform(action:()=>Promise<unknown>){setBusy(true);setError('');try{await action();}catch(reason){setError(errorText(reason));}finally{setBusy(false);}}
  return <>
    {error&&!dialog&&<Alert color="red" role="alert">{error}</Alert>}
    <Group gap="xs">
      <Button variant="default" onClick={()=>open('new')}>Neue Session</Button>
      {session&&(session.state==='recording'||session.state==='finishing')?
        <Button variant="light" loading={busy} onClick={()=>void perform(()=>collectionAction('sessions/'+session.id+'/pause'))}>Aufnahme pausieren</Button>:
        session&&<Button loading={busy} onClick={()=>open('resume')}>Aufnahme fortsetzen</Button>}
      {onReview&&<Button variant="subtle" disabled={!session?.images} onClick={onReview}>Bilder prüfen</Button>}
      {onTraining&&<Button variant="subtle" onClick={onTraining}>Training öffnen</Button>}
    </Group>
    <Modal stackId="collection-controls" opened={dialog!==null} onClose={()=>!busy&&setDialog(null)} title={dialog==='new'?'Neue Sammelsession':'Aufnahme fortsetzen'} aria-label={dialog==='new'?'Neue Sammelsession':'Aufnahme fortsetzen'} centered>
      <Stack>
        {error&&<Alert color="red" role="alert">{error}</Alert>}
        {dialog==='new'&&<TextInput label="Sessionname" value={name} onChange={event=>setName(event.currentTarget.value)} maxLength={100} />}
        <GoalFields session={dialog==='resume'?session:undefined} mode={mode} setMode={setMode} count={count} setCount={setCount}/>
        <Button loading={busy} disabled={dialog==='new'&&!name.trim()} onClick={()=>void perform(async()=>{
          if(dialog==='new')await collectionAction('sessions',{name,goal:selectedGoal(mode,count)});
          else if(session)await collectionAction('sessions/'+session.id+'/resume',{goal:selectedGoal(mode,count)});
          setDialog(null);
        })}>{dialog==='new'?'Session erstellen':'Aufnahme fortsetzen'}</Button>
      </Stack>
    </Modal>
  </>;
}
