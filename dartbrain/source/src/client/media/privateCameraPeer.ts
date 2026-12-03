/** Native media-track SDP stays on the authenticated private owner/device socket route. */
export async function gatheredDescription(
  pc: RTCPeerConnection,
): Promise<{ type: 'offer' | 'answer'; sdp: string }> {
  if (pc.iceGatheringState !== 'complete')
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', changed);
        resolve();
      };
      const changed = () => {
        if (pc.iceGatheringState === 'complete' || pc.connectionState === 'closed') finish();
      };
      const timer = setTimeout(finish, 2000);
      pc.addEventListener('icegatheringstatechange', changed);
      changed();
    });
  const description = pc.localDescription;
  if (!description?.sdp || !['offer', 'answer'].includes(description.type) || description.sdp.length > 12000)
    throw new Error('Die private Videoverbindung konnte nicht ausgehandelt werden.');
  return { type: description.type as 'offer' | 'answer', sdp: description.sdp };
}
