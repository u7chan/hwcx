export const homeInside = '/home/agent'
export const optInside = '/opt/hwcx'
export const sharedInside = optInside + '/shared'

export function isolatedDir(dir: string, id: string) {
  return dir + '/isolated/' + id
}

export function isolatedHome(agentDir: string) {
  return agentDir + '/home'
}
