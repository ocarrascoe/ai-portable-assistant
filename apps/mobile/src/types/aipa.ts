export type FaceState =
  | 'IDLE'
  | 'LISTENING'
  | 'THINKING'
  | 'WORKING'
  | 'WAITING'
  | 'SPEAKING'
  | 'ERROR';

export interface AgentConversationSummary {
  id: string;
  title: string;
  workspace: string;
  status: string;
  step_count: number;
  preview: string;
  last_modified: string;
  is_current?: boolean;
  model?: string;
}

export interface UnreadCompletionItem {
  id: string;
  title: string;
  workspace: string;
  stepCount: number;
  preview: string;
  unreadAt: number;
}
