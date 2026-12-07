const TEMAS = [
  { clave: 'ano_nuevo', nombre: 'Año Nuevo', emoji: '🎆', color: '#243b76', acento: '#f5c542', decoracion: '🎆', prioridad: 100 },
  { clave: 'reyes_magos', nombre: 'Reyes Magos', emoji: '👑', color: '#4c367d', acento: '#f3c969', decoracion: '👑', prioridad: 80 },
  { clave: 'san_valentin', nombre: 'San Valentín', emoji: '💘', color: '#a61e5c', acento: '#f47ca8', decoracion: '💘 🌹', prioridad: 80 },
  { clave: 'carnaval_barranquilla', nombre: 'Carnaval de Barranquilla', emoji: '🎭', color: '#a62048', acento: '#ffc928', decoracion: '🎭 🎉', prioridad: 80 },
  { clave: 'dia_mujer', nombre: 'Día de la Mujer', emoji: '🌷', color: '#8d3b83', acento: '#f0a6d5', decoracion: '🌷 💐', prioridad: 80 },
  { clave: 'dia_hombre', nombre: 'Día del Hombre', emoji: '👔', color: '#285c78', acento: '#71c5ba', decoracion: '👔 ✨', prioridad: 80 },
  { clave: 'semana_santa', nombre: 'Semana Santa', emoji: '✝️', color: '#655078', acento: '#d6c8aa', decoracion: '✝️ 🕊️', prioridad: 85 },
  { clave: 'dia_nino', nombre: 'Día del Niño', emoji: '🐰', color: '#347c81', acento: '#f3c95e', decoracion: '🐰 🌈', prioridad: 80 },
  { clave: 'dia_madre', nombre: 'Día de la Madre', emoji: '🌹', color: '#9d315e', acento: '#ef9fba', decoracion: '🌹 💐', prioridad: 80 },
  { clave: 'dia_padre', nombre: 'Día del Padre', emoji: '👨', color: '#315a73', acento: '#d6a95f', decoracion: '👨 🎁', prioridad: 80 },
  { clave: 'virgen_carmen', nombre: 'Virgen del Carmen', emoji: '🚗', color: '#6a342f', acento: '#e3bd6a', decoracion: '🚗 🌼', prioridad: 80 },
  { clave: 'independencia_colombia', nombre: 'Independencia de Colombia', emoji: '🇨🇴', color: '#195b45', acento: '#f0c94b', decoracion: '🇨🇴 🎉', prioridad: 80 },
  { clave: 'feria_flores', nombre: 'Feria de las Flores', emoji: '🌸', color: '#3e7657', acento: '#ef9eb6', decoracion: '🌸 🌺', prioridad: 80, programacion: true },
  { clave: 'amor_amistad', nombre: 'Amor y Amistad', emoji: '💝', color: '#9d174d', acento: '#fb7185', decoracion: '💝 🌹', prioridad: 80 },
  { clave: 'halloween', nombre: 'Halloween', emoji: '🎃', color: '#3b1b50', acento: '#f47b20', decoracion: '🎃 🦇', prioridad: 80 },
  { clave: 'todos_santos', nombre: 'Día de Todos los Santos', emoji: '🕯️', color: '#54455f', acento: '#d3b574', decoracion: '🕯️ ✨', prioridad: 80 },
  { clave: 'black_friday', nombre: 'Black Friday y Cyber Monday', emoji: '🛍️', color: '#27253b', acento: '#a78bfa', decoracion: '🛍️ ✨', prioridad: 80 },
  { clave: 'dia_velitas', nombre: 'Día de las Velitas', emoji: '🕯️', color: '#34436f', acento: '#f4ce68', decoracion: '🕯️ ✨', prioridad: 90 },
  { clave: 'navidad', nombre: 'Navidad', emoji: '🎄', color: '#176044', acento: '#db394b', decoracion: '🎄 🎁 ❄️', prioridad: 50 },
  { clave: 'novenas', nombre: 'Novenas de Aguinaldos', emoji: '🎶', color: '#27624f', acento: '#dfbd67', decoracion: '🎶 ⭐', prioridad: 85 },
  { clave: 'nochebuena', nombre: 'Nochebuena', emoji: '🎁', color: '#7c2636', acento: '#e4bd5c', decoracion: '🎁 🕯️', prioridad: 95 },
  { clave: 'navidad_dia', nombre: 'Navidad', emoji: '🎅', color: '#176044', acento: '#db394b', decoracion: '🎅 🎄 🎁', prioridad: 96 },
  { clave: 'inocentes', nombre: 'Día de los Inocentes', emoji: '😂', color: '#4b3f85', acento: '#f0c848', decoracion: '😂 🎉', prioridad: 90 },
  { clave: 'fin_anio', nombre: 'Fin de Año', emoji: '🎆', color: '#25315f', acento: '#e8bb4e', decoracion: '🎆 ✨', prioridad: 98 },
];

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dia = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const mover = (d, n) => new Date(d.getTime() + n * 86400000);
function pascua(y) {
  const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mes=Math.floor((h+l-7*m+114)/31),fecha=((h+l-7*m+114)%31)+1;
  return dia(y,mes,fecha);
}
function nthWeekday(y,m,weekday,n) {
  const first=dia(y,m,1).getUTCDay();
  return dia(y,m,1 + ((weekday-first+7)%7) + 7*(n-1));
}
function lastSaturday(y,m) {
  const last=dia(y,m+1,0);
  return mover(last,-((last.getUTCDay()-6+7)%7));
}
function fechasPredeterminadas(clave,y) {
  const easter=pascua(y);
  const thanksgiving=nthWeekday(y,11,4,4);
  const blackFriday=mover(thanksgiving,1);
  const finNav=(startMonth,startDay,endMonth,endDay) => ({ inicio:iso(dia(y,startMonth,startDay)), fin:iso(dia(endMonth<startMonth?y+1:y,endMonth,endDay)) });
  const map={
    ano_nuevo:()=>finNav(12,31,1,1), reyes_magos:()=>finNav(1,2,1,6), san_valentin:()=>finNav(2,1,2,14),
    carnaval_barranquilla:()=>({inicio:iso(mover(easter,-50)),fin:iso(mover(easter,-47))}),
    dia_mujer:()=>finNav(3,1,3,8), dia_hombre:()=>finNav(3,1,3,19),
    semana_santa:()=>({inicio:iso(mover(easter,-7)),fin:iso(easter)}),
    dia_nino:()=>({inicio:iso(dia(y,4,1)),fin:iso(lastSaturday(y,4))}),
    dia_madre:()=>({inicio:iso(dia(y,5,1)),fin:iso(nthWeekday(y,5,0,2))}),
    dia_padre:()=>({inicio:iso(dia(y,6,1)),fin:iso(nthWeekday(y,6,0,3))}),
    virgen_carmen:()=>finNav(7,1,7,16), independencia_colombia:()=>finNav(7,1,7,20),
    amor_amistad:()=>({inicio:iso(dia(y,9,1)),fin:iso(nthWeekday(y,9,6,3))}),
    halloween:()=>finNav(10,1,10,31), todos_santos:()=>finNav(11,1,11,1),
    black_friday:()=>({inicio:iso(mover(thanksgiving,-3)),fin:iso(mover(blackFriday,3))}),
    dia_velitas:()=>finNav(12,7,12,8), navidad:()=>finNav(11,1,1,6),
    novenas:()=>finNav(12,16,12,24), nochebuena:()=>finNav(12,24,12,24),
    navidad_dia:()=>finNav(12,24,12,25), inocentes:()=>finNav(12,28,12,28), fin_anio:()=>finNav(12,31,1,1),
  };
  return map[clave]?.() || null; // Feria de las Flores depende de la programación oficial.
}
function fechaBogota(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
async function temaAutomatico(db, now = new Date(), personalizadas = []) {
  const hoy=fechaBogota(now), anio=Number(hoy.slice(0,4));
  const {rows}=await db.query(`SELECT tema_clave, inicio::text, fin::text FROM temporadas_fechas WHERE EXTRACT(YEAR FROM inicio) IN ($1,$2)`,[anio-1,anio]);
  const ciclos=new Map(rows.map(r=>[`${r.tema_clave}:${r.inicio.slice(0,4)}`,r]));
  const candidatos=[];
  for (const tema of [...TEMAS,...personalizadas]) {
    for(const ciclo of [anio-1,anio]) {
      const manual=ciclos.get(`${tema.clave}:${ciclo}`);
      const f=manual ? {inicio:manual.inicio,fin:manual.fin} : fechasPredeterminadas(tema.clave,ciclo);
      if(f && f.inicio<=hoy && f.fin>=hoy) candidatos.push({...tema,inicio:f.inicio});
    }
  }
  candidatos.sort((a,b)=>(b.prioridad??70)-(a.prioridad??70) || b.inicio.localeCompare(a.inicio));
  return candidatos[0] || null;
}
module.exports={TEMAS,fechasPredeterminadas,fechaBogota,temaAutomatico};
