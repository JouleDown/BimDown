/** The table of the runs that connect to a port of `domain`. */
export function portTable(domain: string): string {
  switch (domain) {
    case 'hvac': return 'duct';
    case 'electrical': return 'conduit';
    case 'cable_tray_conduit': return 'cable_tray';
    default: return 'pipe';
  }
}
