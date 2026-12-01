import { gameEventTypes } from './gameEvents';

export const mqttEventTypes = ['dart_hit', 'visit_finalized', ...gameEventTypes] as const;
export type MqttEventType = (typeof mqttEventTypes)[number];

export interface MqttAutomation {
  baseTopic: string;
  events: Record<MqttEventType, boolean>;
  state: boolean;
  discovery: boolean;
}

export const defaultMqttAutomation: MqttAutomation = {
  baseTopic: 'dartbrain', state: false, discovery: false,
  events: { dart_hit: true, visit_finalized: true, bust: false, leg_won: false, set_won: false, match_won: false,
    player_changed: false, visit_corrected: false, new_match: false },
};
