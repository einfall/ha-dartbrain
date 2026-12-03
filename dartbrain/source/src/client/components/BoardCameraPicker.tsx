import {Button,Group,Menu,Text} from '@mantine/core';
import {CameraIcon} from './AppIcons';
export interface BoardCameraChoice {id:string;label:string;available:boolean;reason?:string}
export function BoardCameraPicker({choices,selected,cameraCount,onSelect,onManage}:{choices:BoardCameraChoice[];selected:string|null;cameraCount:number;onSelect:(id:string|null)=>void;onManage:()=>void}){
 const choice=choices.find(c=>c.id===selected);
 return <Group gap={5} wrap="nowrap" miw={0} className="board-camera-picker">
  <Button size="compact-xs" variant="default" leftSection={<CameraIcon/>} aria-label="Kameras"
    title={`${cameraCount} Kameras verbunden – verbinden, verwalten und einstellen`} onClick={onManage}><span data-testid="connected-camera-count">{cameraCount}</span></Button>
  <Menu withinPortal position="bottom-end">
   <Menu.Target><Button size="compact-xs" variant="default" aria-label="Ansicht wählen" title="Grafik oder Livebild wählen">Ansicht</Button></Menu.Target>
   <Menu.Dropdown>
    <Menu.Item onClick={()=>onSelect(null)}>Grafik</Menu.Item>
    {choices.map(c=><Menu.Item key={c.id} disabled={!c.available} title={c.reason} onClick={()=>onSelect(c.id)}>{c.label}</Menu.Item>)}
   </Menu.Dropdown>
  </Menu>
  {choice&&<Text size="xs" fw={600} maw={140} miw={0} className="board-camera-picker__selected-name" truncate data-testid="selected-camera-name" title={choice.label}>{choice.label}</Text>}
 </Group>;
}
