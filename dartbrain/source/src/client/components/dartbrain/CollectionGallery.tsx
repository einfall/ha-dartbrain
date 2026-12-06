import {CollectionModal as Modal} from './CollectionModal';
import { useEffect,useState } from 'react';
import { Alert,Button,Checkbox,Group,Paper,Select,SimpleGrid,Stack,Text } from '@mantine/core';
import type { CaptureLabel,CollectionImage } from '../../../shared/collection';
import { trainingImageToBoard } from '../../../shared/trainingFrame';
import { scoreFromBoardCoords } from '../../../shared/scoring';
import { collectionAction,collectionImageUrl } from './collectionApi';
import { errorText,settingsRequest } from './settingsApi';

const originName=(label:CaptureLabel)=>label.origin==='manual'?'Position manuell korrigiert':label.origin==='legacy'?'Frühere Einzelmarkierung':'vom Modell übernommen';
export function CollectionGallery({sessionId,onClose}:{sessionId:string;onClose:()=>void}) {
  const [images,setImages]=useState<CollectionImage[]>([]);
  const [total,setTotal]=useState(0);
  const [offset,setOffset]=useState(0);
  const [chosen,setChosen]=useState<CollectionImage>();
  const [error,setError]=useState('');
  const [version,setVersion]=useState(0);
  useEffect(()=>{
    const request=new AbortController();setError('');
    void settingsRequest<{images:CollectionImage[];total:number}>('/training/sessions/'+sessionId+'/images?offset='+offset+'&limit=24',{signal:request.signal})
      .then(reply=>{if(!request.signal.aborted){setImages(reply.data.images);setTotal(reply.data.total);}})
      .catch(reason=>{if(!request.signal.aborted)setError(errorText(reason));});
    return ()=>request.abort();
  },[sessionId,offset,version]);
  return <Modal stackId="collection-gallery" opened onClose={onClose} title="Bilder prüfen" aria-label="Bilder prüfen" closeButtonProps={{'aria-label':'Bildprüfung schließen'}} size="xl" centered>
    <Stack>
      {error&&<Alert color="red" role="alert">{error}</Alert>}
      <Text size="sm">Korrekturen in dieser Galerie ändern keine abgeschlossenen Spiele. Originalfotos und ursprüngliche Vorhersagen bleiben abrufbar.</Text>
      <Text role="status">{total} Nachherbilder</Text>
      <SimpleGrid cols={{base:1,xs:2,sm:3}}>
        {images.map(image=><Paper key={image.id} withBorder radius="md" p="xs">
          <Stack gap="xs">
            <Button variant="transparent" h="auto" p={0} onClick={()=>setChosen(image)} aria-label={'Bild prüfen: '+image.cameraName+' · '+image.id}>
              <img src={collectionImageUrl(image.id)} alt={'Originalaufnahme '+image.cameraName} loading="lazy" style={{width:'100%',aspectRatio:'1',objectFit:'contain'}}/>
            </Button>
            <Text size="sm" fw={600}>{image.cameraName}{image.kind === 'duplicate' ? ' · Doppelerkennung' : image.kind === 'missed' ? ' · Übersehener Wurf' : ''}</Text>
            <Text size="xs">{new Date(image.capturedAt).toLocaleString()} · {image.geometry.modelKey} · {image.geometry.modelSize} px</Text>
            <Text size="xs" c={image.review==='excluded'?'red':'dimmed'}>{image.review==='manual'?'Manuell bearbeitet':image.review==='legacy'?'Bisherige Einzelmarkierung':image.review==='excluded'?'Ausgeschlossen':'Vom Modell übernommen'}</Text>
          </Stack>
        </Paper>)}
      </SimpleGrid>
      <Group justify="space-between"><Button variant="default" disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-24))}>Zurück</Button>
        <Button variant="default" disabled={offset+24>=total} onClick={()=>setOffset(n=>n+24)}>Weitere Bilder</Button></Group>
    </Stack>
    {chosen&&<ImageEditor key={chosen.id} initial={chosen} onClose={()=>setChosen(undefined)} onSaved={image=>{setChosen(image);setVersion(n=>n+1);}}/>}
  </Modal>;
}

function ImageEditor({initial,onClose,onSaved}:{initial:CollectionImage;onClose:()=>void;onSaved:(image:CollectionImage)=>void}) {
  const [image,setImage]=useState(initial);
  const [labels,setLabels]=useState<CaptureLabel[]>(structuredClone(initial.labels));
  const [selected,setSelected]=useState(initial.labels[0]?.id??'');
  const [history,setHistory]=useState<Array<{revision:number;at?:number;image?:CollectionImage}>>([]);
  const [view,setView]=useState('current');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [independent,setIndependent]=useState(initial.independentReview??false);
  const current=labels.find(l=>l.id===selected);
  const historic=view.startsWith('revision-')?history.find(h=>'revision-'+h.revision===view)?.image:undefined;
  const displayed=view==='before'&&image.beforeImage?image.beforeImage:image;
  const markers=view==='predictions'||view==='before'?displayed.predictions.map(p=>({id:p.id,image:p.image,origin:'model' as const,excluded:false})):historic?.labels??labels;
  const readOnly=view!=='current';
  useEffect(()=>{void settingsRequest<typeof history>('/training/images/'+image.id+'/history').then(reply=>setHistory(reply.data)).catch(()=>{});},[image.id,image.revision]);
  async function save(action:'labels'|'empty'|'exclude') {
    setBusy(true);setError('');
    try {
      const saved=await collectionAction<CollectionImage>('images/'+image.id,{action,revision:image.revision,eventId:crypto.randomUUID(),labels,independentReview:independent},'PATCH');
      setImage(saved);setLabels(structuredClone(saved.labels));onSaved(saved);
    }catch(reason){setError(errorText(reason));}finally{setBusy(false);}
  }
  const update=(patch:Partial<CaptureLabel>)=>setLabels(all=>all.map(label=>label.id===selected?{...label,...patch}:label));
  const mark=(point:[number,number])=>{
    const board=trainingImageToBoard(point,image.geometry);if(!board)return;
    const score=scoreFromBoardCoords(board[0],board[1]);
    update({image:point,visibility:'visible',label:score.label,points:score.points,origin:'manual'});
  };
  return <Modal stackId="collection-image" opened onClose={onClose} title="Originalbild und Markierungen" aria-label="Originalbild und Markierungen" closeButtonProps={{'aria-label':'Bildeditor schließen'}} size="lg" centered zIndex={470}>
    <Stack>
      {error&&<Alert role="alert" color="red">{error}</Alert>}
      <Text size="sm">{image.cameraName} · Wurf {image.throwId} · {image.geometry.modelKey} · {image.geometry.modelSize} px</Text>
      <Select label="Ansicht" value={view} onChange={value=>setView(value??'current')} allowDeselect={false}
        data={[{value:'current',label:'Aktuelle Beschriftung'},{value:'predictions',label:'Ursprüngliche Modellvorhersagen'},
          ...(image.beforeImage?[{value:'before',label:'Letztes ruhiges Vorherbild'}]:[]),
          ...history.filter(h=>h.image).map(h=>({value:'revision-'+h.revision,label:'Stand '+h.revision+' · '+new Date(h.at!).toLocaleString()}))]}/>
      <div role="group" tabIndex={readOnly?-1:0} aria-label="Spitze im vollständigen Originalbild markieren" style={{position:'relative',width:'100%',aspectRatio:'1',touchAction:'manipulation'}}
        onClick={event=>{
          if(readOnly||!current)return;
          const box=event.currentTarget.getBoundingClientRect();const point:[number,number]=[(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height];
          mark(point);
        }} onKeyDown={event=>{
          if(readOnly||!current)return;
          const movement:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
          const move=movement[event.key];if(!move)return;event.preventDefault();
          const point=current.image??[0.5,0.5];const step=(event.shiftKey?10:1)/image.geometry.modelSize;
          mark([Math.max(0,Math.min(1,point[0]+move[0]*step)),Math.max(0,Math.min(1,point[1]+move[1]*step))]);
        }}>
        <img src={collectionImageUrl(displayed.id)} alt="Unverändertes vollständiges Modellbild einschließlich Außenring" draggable={false} style={{width:'100%',height:'100%',objectFit:'contain'}}/>
        {markers.filter(l=>l.image).map((label,index)=><span key={label.id} role="img" aria-label={'Spitze '+(index+1)+(label.origin==='manual'?' manuell':' Modell')}
          style={{position:'absolute',left:label.image![0]*100+'%',top:label.image![1]*100+'%',width:18,height:18,transform:'translate(-50%,-50%)',
            border:'2px '+(label.excluded?'dashed':'solid')+' '+(label.origin==='manual'?'#22bb88':'#ffc107'),borderRadius:'50%',pointerEvents:'none'}}/>)}
      </div>
      {view==='predictions'&&<Text size="sm">Ursprüngliche Spitzen: {image.predictions.length?image.predictions.map((p,i)=>`${i+1}: ${p.label}, ${p.points} Punkte, ${(p.confidence*100).toFixed(1)} % Sicherheit`).join(' · '):'keine erkannt'}.</Text>}
      {!readOnly&&<>
        <Select label="Spitze auswählen" value={selected||null} data={labels.map((label,i)=>({value:label.id,label:`Spitze ${i+1} · ${label.label??'Wert unbekannt'} · ${originName(label)}`}))} onChange={value=>setSelected(value??'')}/>
        {current&&<>
          <Text size="sm">{originName(current)}{current.scoreOrigin==='manual'?' · Wurfwert manuell korrigiert':''}</Text>
          <Checkbox label="Verdeckt / Position unbekannt" checked={current.visibility!=='visible'} onChange={event=>update(event.currentTarget.checked?{image:null,visibility:'occluded',origin:'manual'}:{visibility:'unknown'})}/>
          <Checkbox label="Diese falsche Spitze ausschließen" checked={current.excluded} onChange={event=>update({excluded:event.currentTarget.checked})}/>
        </>}
        <Button variant="light" onClick={()=>{const id='manual-'+crypto.randomUUID();setLabels(all=>[...all,{id,image:null,label:null,points:null,visibility:'unknown',origin:'manual',scoreOrigin:'manual',excluded:false}]);setSelected(id);}}>
          Fehlende sichtbare Spitze ergänzen
        </Button>
        <Text size="xs" c="dimmed">Spitze wählen und die Eintrittsstelle im Foto antippen. Pfeiltasten verschieben die Markierung pixelweise. Eine verdeckte Spitze bleibt ohne Bildkoordinate. Ein sichtbarer Dart im schwarzen Außenring wird als Miss mit 0 Punkten gespeichert.</Text>
        <Checkbox label="Gesamtes Bild unabhängig geprüft" checked={independent} onChange={event=>setIndependent(event.currentTarget.checked)}/>
        <Group><Button loading={busy} onClick={()=>void save('labels')}>Markierungen speichern</Button>
          <Button variant="default" loading={busy} onClick={()=>void save('empty')}>Als Leerbild bestätigen</Button>
          <Button variant="subtle" color="red" loading={busy} onClick={()=>void save('exclude')}>Beispiel ausschließen</Button></Group>
      </>}
    </Stack>
  </Modal>;
}
