import {CollectionModal as Modal} from './CollectionModal';
import { useEffect,useState } from 'react';
import { Alert,Button,Checkbox,Group,Paper,Select,SimpleGrid,Stack,Switch,Text,TextInput,Title } from '@mantine/core';
import type { CollectionSession,DatasetVersion } from '../../../shared/collection';
import { errorText,settingsRequest } from './settingsApi';
import { FieldTrial } from './FieldTrial';
import { CollectionControls,GoalFields,selectedGoal } from './CollectionControls';
import { CollectionGallery } from './CollectionGallery';
import { byteLabel,collectionAction,collectionExportUrl,useCollectionStatus } from './collectionApi';

export function SessionSummary({session}:{session:CollectionSession}) {
  return <Stack gap="xs">
    <Text fw={700}>{session.name} · {session.state==='recording'?'Aufnahme läuft':session.state==='finishing'?'Letzte Perspektiven werden gesichert':'Aufnahme pausiert'}</Text>
    <SimpleGrid cols={{base:2,sm:3}} spacing="xs">
      {[[session.throws,'Würfe'],[session.images,'Kamerabilder'],[session.beforeImages,'Vorherbilder'],
        [session.automatic,'Vom Modell übernommen'],[session.manual,'Manuell bearbeitet'],[byteLabel(session.bytes),'Originalspeicher']].map(([value,label])=>
        <Paper withBorder p="sm" radius="md" key={label}><Text fw={700}>{value}</Text><Text size="xs" c="dimmed">{label}</Text></Paper>)}
    </SimpleGrid>
    <Text size="sm">Letzte Aufnahme: {session.lastCaptureAt?new Date(session.lastCaptureAt).toLocaleString():'noch keine'}</Text>
    {session.goal&&<Text size="sm" role="status">Bildziel: {session.goal.collected} von {session.goal.additional} weiteren Kamerabildern · {session.goal.remaining} offen
      {session.goal.overshoot>0?` · ${session.goal.overshoot} zusätzliche Perspektiven bereits ausgelöster Aufnahmen`:''}</Text>}
    {session.reason&&<Alert color="yellow" role="status">{session.reason}</Alert>}
  </Stack>;
}
interface DeletePlan {session:CollectionSession;datasets:DatasetVersion[];revision:string}
export function TrainingEditor({openReview=false}:{openReview?:boolean}) {
  const {status,error:loadError}=useCollectionStatus();
  const [enabled,setEnabled]=useState(false);
  const [goalMode,setGoalMode]=useState('unlimited');
  const [goalCount,setGoalCount]=useState<number|string>(50);
  const [trialOpen,setTrialOpen]=useState(false);
  const [gallery,setGallery]=useState(false);
  const [plan,setPlan]=useState<DeletePlan>();
  const [clearOnly,setClearOnly]=useState(false);
  const [selection,setSelection]=useState<string[]>([]);
  const [datasetName,setDatasetName]=useState('');
  const [datasetPreview,setDatasetPreview]=useState<{images:number;automatic:number;manual:number;notice:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const session=status?.sessions.find(s=>s.id===status.activeSessionId);
  useEffect(()=>{setEnabled(session?.state==='recording');setGoalMode(session?.goal&&session.goal.remaining>0?'remaining':'unlimited');},[session?.id,session?.state]);
  useEffect(()=>{if(openReview&&session)setGallery(true);},[openReview,session?.id]);
  async function perform(action:()=>Promise<unknown>){setBusy(true);setError('');setNotice('');try{await action();}catch(reason){setError(errorText(reason));}finally{setBusy(false);}}
  return <Stack gap="lg">
    {(error||loadError)&&<Alert color="red" role="alert">{error||loadError}</Alert>}
    {!status&&!loadError&&<Text role="status">Sammlungen werden geladen …</Text>}
    {status&&<>
      <Title order={3} size="h5">Sammelsessions</Title>
      <Text size="sm">Eine benannte Session kann mehrere Partien und Spielabende umfassen. Aufnahme und späteres Modelltraining sind getrennte Vorgänge.</Text>
      <Select label="Sammelsession" value={status.activeSessionId} allowDeselect={false}
        data={status.sessions.map(s=>({value:s.id,label:s.name+' · '+s.images+' Kamerabilder · '+(s.state==='recording'?'aktiv':'pausiert')}))}
        onChange={id=>id&&void perform(()=>collectionAction('sessions/'+id+'/select'))}/>
      <CollectionControls session={session} onReview={()=>setGallery(true)}/>
      {session&&<SessionSummary session={session}/>}
      {status.pending>0&&<Text size="sm" role="status">{status.pending} Bildübertragungen sind noch offen. Sie behalten ihre beim Wurf vergebene Session-Zuordnung.</Text>}
      <Switch label="Trainingsbilder lokal speichern" checked={enabled} onChange={event=>setEnabled(event.currentTarget.checked)}
        description="Speichert die vollständigen quadratischen Modellbilder. Eine Kamera benötigt Medienfreigabe. Auf dem Foto kann auch die Umgebung der Scheibe zu sehen sein."/>
      {enabled&&<GoalFields session={session} mode={goalMode} setMode={setGoalMode} count={goalCount} setCount={setGoalCount}/>}
      <Group><Button loading={busy} onClick={()=>void perform(async()=>{
        if(!session){await collectionAction('sessions',{name:'Neue Sammlung',goal:selectedGoal(goalMode,goalCount)});}
        else if(enabled)await collectionAction('sessions/'+session.id+'/resume',{goal:selectedGoal(goalMode,goalCount)});
        else await collectionAction('sessions/'+session.id+'/pause');
        setNotice(enabled?'Die Aufnahme ist für diese Spielanzeige aktiv.':'Die Aufnahme ist pausiert.');
      })} disabled={!session&&!enabled}>Speichern</Button></Group>
      <Text size="sm" c="dimmed">Originalbilder werden dauerhaft lokal archiviert. Es gibt keine automatische Verdrängung bei 1.000 Bildern oder 512 MiB. Bei Speichermangel pausiert die Aufnahme mit einem Hinweis.</Text>
      <Group>
        <Button variant="default" disabled={!session||session.state!=='recording'} loading={busy}
          onClick={()=>void perform(async()=>{await collectionAction('capture',{kind:'missed'});setNotice('Kamerabilder angefordert. Das Sichern allein verändert den Spielstand nicht.');})}>Übersehenen Wurf sichern</Button>
        <Button variant="default" disabled={!session||session.state!=='recording'} loading={busy}
          onClick={()=>void perform(async()=>{await collectionAction('capture',{kind:'empty'});setNotice('Leerbild angefordert. Bitte die tatsächlich leere Scheibe im Bild lassen.');})}>Leere Scheibe sichern</Button>
      </Group>
      <Group>
        <Button component="a" href={session?collectionExportUrl('sessions',session.id):undefined} disabled={!session?.images} variant="default">Als ZIP exportieren</Button>
        <Button variant="subtle" color="orange" disabled={!session?.images} onClick={()=>session&&void perform(async()=>{
          const result=await settingsRequest<DeletePlan>('/training/sessions/'+session.id+'/delete-preview');setClearOnly(true);setPlan(result.data);
        })}>Sammlung leeren</Button>
        <Button variant="subtle" color="red" disabled={!session} onClick={()=>session&&void perform(async()=>{
          const result=await settingsRequest<DeletePlan>('/training/sessions/'+session.id+'/delete-preview');setClearOnly(false);setPlan(result.data);
        })}>Session löschen</Button>
      </Group>
      <Text size="xs" c="dimmed">ZIPs enthalten unveränderte PNGs und eine versionierte manifest.jsonl mit einem Eintrag je Kamerabild, dessen Geometrie, Vorhersagen und Beschriftungen.</Text>
      <Title order={3} size="h5">Feste Datensatzversionen</Title>
      <Text size="sm">Wähle eine oder mehrere Sessions. Ein gesicherter Datensatz behält seine eigenen Original- und Beschriftungsstände, auch wenn du eine Quellsession später löschst oder weiter sammelst.</Text>
      {status.sessions.map(s=><Checkbox key={s.id} label={s.name+' · '+s.images+' Bilder'} checked={selection.includes(s.id)}
        onChange={event=>{const checked=event.currentTarget.checked;setSelection(all=>checked?[...all,s.id]:all.filter(id=>id!==s.id));}}/>)}
      <Button variant="light" disabled={!selection.length} loading={busy} onClick={()=>void perform(async()=>{
        const preview=await collectionAction<{images:number;automatic:number;manual:number;notice:string}>('datasets/preview',{sessionIds:selection});
        setDatasetName('Datensatz '+new Date().toLocaleDateString());setDatasetPreview(preview);
      })}>Datensatzstand sichern</Button>
      {status.datasets.map(dataset=><Paper withBorder p="sm" key={dataset.id}><Stack gap="xs">
        <Text fw={600}>{dataset.name}</Text><Text size="sm">{dataset.images} Bilder · {dataset.automatic} automatisch · {dataset.manual} manuell · {dataset.independentlyReviewed} unabhängig geprüft · {byteLabel(dataset.bytes)}</Text>
        <Text size="xs">{new Date(dataset.createdAt).toLocaleString()} · {dataset.sessions.map(s=>s.name).join(', ')}</Text>
        <Button component="a" variant="subtle" href={collectionExportUrl('datasets',dataset.id)}>Datensatz als ZIP exportieren</Button>
      </Stack></Paper>)}
      <Alert color="blue">Modelltraining wird erst nach der Prüfung mit echten Würfen und Kameras angebunden. Ein gesicherter Datensatz startet keinen Rechenauftrag und ersetzt keines der Originalmodelle.</Alert>
    </>}
    {notice&&<Text role="status">{notice}</Text>}
    <Button variant="light" aria-expanded={trialOpen} onClick={()=>setTrialOpen(open=>!open)}>100-Wurf-Praxistest</Button>
    {trialOpen&&<FieldTrial/>}
    {gallery&&session&&<CollectionGallery sessionId={session.id} onClose={()=>setGallery(false)}/>}
    <Modal stackId="collection-delete" aria-label={plan?`Session ‚${plan.session.name}‘ mit ${plan.session.images} Bildern ${clearOnly?'leeren':'löschen'}?`:undefined} opened={!!plan} onClose={()=>!busy&&setPlan(undefined)} title={plan?`Session ‚${plan.session.name}‘ mit ${plan.session.images} Bildern ${clearOnly?'leeren':'löschen'}?`:''} centered>
      {plan&&<Stack>
        <Text>{plan.session.images} Nachherbilder, {plan.session.beforeImages} Vorherbilder sowie deren Bildzuordnungen, Vorhersagen und Markierungen werden aus dieser Session entfernt. Andere Sessions und Spielstände bleiben erhalten.</Text>
        {clearOnly&&<Text>Die benannte Session bleibt anschließend leer und pausiert erhalten.</Text>}
        <Text>Gesicherte Datensatzversionen mit verwendeten Bildern: {plan.datasets.length?plan.datasets.map(d=>d.name).join(', '):'keine'}.</Text>
        <Text size="sm">Diese Datensatzkopien, heruntergeladene ZIPs und fertige Modelle bleiben erhalten.</Text>
        {error&&<Alert color="red" role="alert">{error}</Alert>}
        <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={()=>setPlan(undefined)}>Nein</Button>
          <Button color="red" loading={busy} onClick={()=>void perform(async()=>{
            await collectionAction('sessions/'+plan.session.id+(clearOnly?'/clear':''),{revision:plan.revision,confirmed:true},clearOnly?'POST':'DELETE');setPlan(undefined);setGallery(false);
          })}>Ja, {clearOnly?'leeren':'löschen'}</Button></Group>
      </Stack>}
    </Modal>
    <Modal stackId="collection-dataset" opened={!!datasetPreview} onClose={()=>!busy&&setDatasetPreview(undefined)} title="Datensatzversion sichern" aria-label="Datensatzversion sichern" centered>
      {datasetPreview&&<Stack>
        <Text>{datasetPreview.images} verwendbare Bilder · {datasetPreview.automatic} automatisch · {datasetPreview.manual} manuell.</Text>
        <Text size="sm">{datasetPreview.notice}</Text>
        <TextInput label="Datensatzname" value={datasetName} onChange={event=>setDatasetName(event.currentTarget.value)} maxLength={100}/>
        {error&&<Alert color="red" role="alert">{error}</Alert>}
        <Button loading={busy} disabled={!datasetName.trim()} onClick={()=>void perform(async()=>{
          const saved=await collectionAction<DatasetVersion>('datasets',{name:datasetName,sessionIds:selection});
          setDatasetPreview(undefined);setNotice(`Datensatz „${saved.name}“ mit ${saved.images} Bildern gesichert.`);
        })}>Datensatz speichern</Button>
      </Stack>}
    </Modal>
  </Stack>;
}
