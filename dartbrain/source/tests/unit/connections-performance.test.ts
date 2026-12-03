import { afterEach, expect, it, vi } from 'vitest';
import '../helpers';
import type { WebSocket } from 'ws';
import type { Client } from '../../src/server/types';
import * as protocol from '../../src/shared/protocol';
import { addClient, allClients, broadcastToLobby, broadcastToMatch, dropClient, findSessionSocket, lobbyMessage } from '../../src/server/connections';
import { grantSeat, dropSeats, revokeSeat } from '../../src/server/seats';
import { createLobby, deleteLobby } from '../../src/server/store';

const rooms:string[]=[];
function connection(sessionId:string,patch:Partial<Client>={}) {
  const received:protocol.ServerMessage[]=[];
  const socket={OPEN:1,readyState:1,bufferedAmount:0,send:vi.fn((raw:string)=>received.push(JSON.parse(raw))),terminate:vi.fn()};
  const ws=socket as unknown as WebSocket;
  const client:Client={sessionId,lobbyId:null,matchId:'match',isSpectator:false,deviceId:null,...patch};
  addClient(ws,client);return {ws,client,socket,received};
}
afterEach(()=>{
  for(const [ws] of allClients())dropClient(ws);
  for(const room of rooms.splice(0)){dropSeats(room);deleteLobby(room);}
  vi.restoreAllMocks();
});

it('keeps indexed sessions current through replacement, device role changes and removal',()=>{
  const a=connection('session'),b=connection('session');
  expect(findSessionSocket('session')).toBe(a.ws);
  a.client.deviceId='camera';expect(findSessionSocket('session')).toBe(b.ws);
  b.client.deviceId='camera-b';expect(findSessionSocket('session')).toBeNull();
  a.client.deviceId=null;expect(findSessionSocket('session')).toBe(a.ws);
  addClient(a.ws,{...a.client,sessionId:'replacement'});
  expect(findSessionSocket('session')).toBeNull();expect(findSessionSocket('replacement')).toBe(a.ws);
  dropClient(a.ws);dropClient(a.ws);expect(findSessionSocket('replacement')).toBeNull();
});

it('serializes one ordinary snapshot per broadcast, checks each backlog and refreshes later mutations',()=>{
  const clients=Array.from({length:20},(_,index)=>connection('session-'+index));
  clients[0].socket.bufferedAmount=4*1024*1024+1;
  const message:protocol.ServerMessage={type:'error',message:'first'};
  const serialize=vi.spyOn(protocol,'formatMessage');
  broadcastToMatch('match',message);
  expect(serialize).toHaveBeenCalledOnce();expect(clients[0].socket.terminate).toHaveBeenCalledOnce();
  expect(clients.slice(1).every(client=>client.received[0].type==='error'&&client.received[0].message==='first')).toBe(true);
  message.message='second';broadcastToMatch('match',message);
  expect(serialize).toHaveBeenCalledTimes(2);
  expect(clients[1].received[1]).toEqual(message);
});

it('shares only equal invite variants and rechecks seats, spectator and camera roles on every broadcast',()=>{
  const lobby=createLobby();rooms.push(lobby.id);lobby.inviteCode='private-invite';
  // Put a redacted recipient first to catch accidental in-place message mutation/cache reuse.
  const spec=connection('spectator',{lobbyId:lobby.id,isSpectator:true});
  const host=connection('host',{lobbyId:lobby.id}),guest=connection('guest',{lobbyId:lobby.id});
  const camera=connection('camera',{lobbyId:lobby.id,deviceId:'phone'});
  grantSeat(lobby.id,'host',{host:true,playerIds:[]});grantSeat(lobby.id,'guest',{host:false,playerIds:[]});
  grantSeat(lobby.id,'camera',{host:false,playerIds:[]});
  const snapshot=lobbyMessage(lobby),serialize=vi.spyOn(protocol,'formatMessage');
  broadcastToLobby(lobby.id,snapshot);
  expect(serialize).toHaveBeenCalledTimes(2);
  for(const client of [host,guest])expect(client.received[0]).toMatchObject({lobby:{inviteCode:'private-invite'}});
  for(const client of [spec,camera])expect(client.received[0]).toMatchObject({lobby:{inviteCode:null}});
  revokeSeat(lobby.id,'guest');host.client.isSpectator=true;
  broadcastToLobby(lobby.id,snapshot);
  expect(serialize).toHaveBeenCalledTimes(3);
  for(const client of [host,guest,spec,camera])expect(client.received[1]).toMatchObject({lobby:{inviteCode:null}});
  expect(lobby.inviteCode).toBe('private-invite');
});
