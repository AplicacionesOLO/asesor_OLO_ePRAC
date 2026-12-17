// Íconos de línea, monocromos (heredan el color del texto). Uso: <Icono n="cambios" t={18}/>
const P = {
  cambios:   <><path d="M4 7h11M4 7l3-3M4 7l3 3"/><path d="M20 17H9m11 0-3-3m3 3-3 3"/></>,
  pruebas:   <><path d="M9 3h6M10 3v6l-5.5 9.2A1.8 1.8 0 0 0 6 21h12a1.8 1.8 0 0 0 1.5-2.8L14 9V3"/><path d="M7.5 15h9"/></>,
  documento: <><path d="M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4M8.5 12h7M8.5 16h5"/></>,
  libro:     <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></>,
  manual:    <><path d="M12 6.5C10.3 5 7.8 4.5 4 4.5v13c3.8 0 6.3.5 8 2 1.7-1.5 4.2-2 8-2v-13c-3.8 0-6.3.5-8 2z"/><path d="M12 6.5v13"/></>,
  capas:     <><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></>,
  grafico:   <><path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-3"/></>,
  reloj:     <><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></>,
  usuarios:  <><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/></>,
  candado:   <><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></>,
  salir:     <><path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/></>,
  contraer:  <><path d="M15 6l-6 6 6 6"/></>,
  expandir:  <><path d="M9 6l6 6-6 6"/></>,
  diana:     <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></>,
  clip:      <><path d="M20 11.5 12.3 19.2a5 5 0 0 1-7.1-7.1l8.1-8.1a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3"/></>,
  microfono: <><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></>,
  enviar:    <><path d="M5 12h13M13 6l6 6-6 6"/></>,
  mas:       <><path d="M12 5v14M5 12h14"/></>,
  basura:    <><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></>,
  cerrar:    <><path d="M6 6l12 12M18 6 6 18"/></>,
  util:      <><path d="M7 11v9H4v-9h3zM7 11l4-7a2 2 0 0 1 3 1.7V9h4.6a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.4 20H7"/></>,
  noUtil:    <><path d="M17 13V4h3v9h-3zM17 13l-4 7a2 2 0 0 1-3-1.7V15H5.4a2 2 0 0 1-2-2.3l1.2-7A2 2 0 0 1 6.6 4H17"/></>,
};

export function Icono({ n, t = 18, grosor = 1.7, style }) {
  return <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={grosor} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>{P[n]}</svg>;
}
