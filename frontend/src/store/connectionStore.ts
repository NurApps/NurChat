import { create } from "zustand"

export interface ConnectionState {
  relayConnected: boolean
  setRelayConnected: (connected: boolean) => void
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  relayConnected: true,
  setRelayConnected: (connected) => set({ relayConnected: connected }),
}))
