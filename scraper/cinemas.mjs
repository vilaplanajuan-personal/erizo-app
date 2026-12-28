// Datos fijos de cada complejo: zona y dirección. Si una cadena abre un cine
// nuevo, aparece igual en la app (zona "Otros") hasta que lo agregues acá.

export const ZONES = ['CABA', 'Norte', 'Oeste', 'Sur'];

export const CINEMAS = {
  // Cinemark Hoyts
  'cinemark-abasto': { zone: 'CABA', area: 'Abasto', address: 'Agüero 665, Abasto Shopping' },
  'cinemark-caballito': { zone: 'CABA', area: 'Caballito', address: 'Av. La Plata 96' },
  'cinemark-dot': { zone: 'CABA', area: 'Saavedra', address: 'Vedia 3626, Shopping DOT' },
  'cinemark-palermo': { zone: 'CABA', area: 'Palermo', address: 'Beruti 3399' },
  'cinemark-parquebrown': { zone: 'CABA', area: 'Villa Soldati', address: 'Av. F. F. de la Cruz 4602' },
  'cinemark-puertomadero': { zone: 'CABA', area: 'Puerto Madero', address: 'Av. Alicia Moreau de Justo 1920' },
  'cinemark-unicenter': { zone: 'Norte', area: 'Martínez', address: 'Paraná 3745, Unicenter' },
  'cinemark-soleil': { zone: 'Norte', area: 'Boulogne', address: 'B. de Yrigoyen 2647, Soleil' },
  'cinemark-tortugas': { zone: 'Norte', area: 'Tortuguitas', address: 'Ramal Pilar km 36,5' },
  'cinemark-malvinasargentinas': { zone: 'Norte', area: 'Malvinas Argentinas', address: 'Av. Pte. Illia 3770, Terrazas de Mayo' },
  'cinemark-moron': { zone: 'Oeste', area: 'Morón', address: 'J. M. de Rosas 658, Plaza Oeste' },
  'cinemark-sanjusto': { zone: 'Oeste', area: 'San Justo', address: 'J. M. de Rosas 3990, San Justo Shopping' },
  'cinemark-moreno': { zone: 'Oeste', area: 'Moreno', address: 'Av. Victoria 1128, Nine Shopping' },
  'cinemark-altoavellaneda': { zone: 'Sur', area: 'Avellaneda', address: 'Av. Güemes 897, Alto Avellaneda' },
  'cinemark-quilmes': { zone: 'Sur', area: 'Quilmes', address: 'Av. Calchaquí 3950' },
  'cinemark-temperley': { zone: 'Sur', area: 'Temperley', address: 'Av. H. Yrigoyen 10669' },
  // Cinépolis
  'cinepolis-houssay': { zone: 'CABA', area: 'Recoleta', address: 'Av. Córdoba 2135, Paseo Houssay' },
  'cinepolis-recoleta': { zone: 'CABA', area: 'Recoleta', address: 'Vicente López 2050, Recoleta Mall' },
  'cinepolis-pilar': { zone: 'Norte', area: 'Pilar', address: '' },
  'cinepolis-merlo': { zone: 'Oeste', area: 'Merlo', address: '' },
  'cinepolis-lujan': { zone: 'Oeste', area: 'Luján', address: '' },
  'cinepolis-avellaneda': { zone: 'Sur', area: 'Avellaneda', address: '' },
  // Showcase
  'showcase-belgrano': { zone: 'CABA', area: 'Belgrano', address: 'Monroe 1655' },
  'showcase-norte': { zone: 'Norte', area: 'Vicente López', address: 'Panamericana y Debenedetti, Norcenter' },
  'showcase-imax': { zone: 'Norte', area: 'Vicente López', address: 'Panamericana y Debenedetti, Norcenter' },
  'showcase-haedo': { zone: 'Oeste', area: 'Haedo', address: 'Av. Dr. Luis Güemes 393' },
  'showcase-quilmes': { zone: 'Sur', area: 'Quilmes', address: '' },
  // Atlas
  'atlas-alcorta': { zone: 'CABA', area: 'Palermo Chico', address: '' },
  'atlas-caballito': { zone: 'CABA', area: 'Caballito', address: 'Av. Rivadavia 5071, piso 2' },
  'atlas-flores': { zone: 'CABA', area: 'Flores', address: '' },
  'atlas-liniers': { zone: 'CABA', area: 'Liniers', address: '' },
  'atlas-patio-bullrich': { zone: 'CABA', area: 'Recoleta', address: '' },
  'atlas-nordelta': { zone: 'Norte', area: 'Nordelta', address: '' },
  'atlas-catan': { zone: 'Oeste', area: 'González Catán', address: '' },
  // Multiplex
  'multiplex-belgrano': { zone: 'CABA', area: 'Belgrano', address: 'Vuelta de Obligado 2199' },
  'multiplex-lavalle': { zone: 'CABA', area: 'Microcentro', address: '' },
  'multiplex-pilar': { zone: 'Norte', area: 'Pilar', address: 'Las Magnolias 754, Palmas del Pilar' },
  'multiplex-canning': { zone: 'Sur', area: 'Canning', address: 'Formosa 653, Las Toscas' },
};
