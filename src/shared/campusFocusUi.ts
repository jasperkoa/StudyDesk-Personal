export interface CampusFocusCredentials {
  endpoint: string
  token: string
}

export interface CampusFocusStatus {
  endpoint: string
  state: 'unconfigured' | 'connecting' | 'connected' | 'offline'
  pending: boolean
  message: string
}
