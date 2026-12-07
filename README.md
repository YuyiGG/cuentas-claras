# Cuentas Claras 🧾

Divide la cuenta del restaurante sin calculadora:

- **Foto a la boleta** → la IA lee cada línea (las cantidades se separan en unidades).
- **Foto a la carta** → se arma el menú y cada uno toca "Pedí" a medida que piden; el total va sumando en vivo.
- **Mesa compartida** con código y QR: cada uno marca desde su celular lo que consumió. Lo compartido se divide solo.
- **Propina** (0/10/15/otra), **descuento general** y verificación contra el total de la boleta.
- **Quién le transfiere a quién**, con la menor cantidad posible de transferencias, datos bancarios para copiar y botón "Marcar pagado".
- **Transparencia**: cálculo línea por línea por persona, "Suma de todos = total ✓" e historial de cada cambio.
- Resumen listo para pegar en WhatsApp.

Sin dependencias ni paso de build: HTML/JS en `public/` y dos funciones serverless en `api/`.

## Publicarla en Vercel (unos 10 minutos)

1. **Sube el proyecto a GitHub** (repo nuevo, arrastra los archivos o usa `git push`).
2. En **vercel.com → Add New → Project**, importa ese repo. Framework preset: **Other**. Deja todo por defecto y dale **Deploy**.
3. **Base de datos (obligatoria para compartir mesas):** en el proyecto, pestaña **Storage → Create Database → Upstash for Redis** (plan gratis) y conéctala al proyecto. Esto crea solo las variables `KV_REST_API_URL` y `KV_REST_API_TOKEN`.
4. **Escaneo con IA:** en **Settings → Environment Variables** agrega `ANTHROPIC_API_KEY` con una clave de https://console.anthropic.com (cada foto cuesta aprox. 1–3 centavos de dólar).
   Opcional: `ANTHROPIC_MODEL` para cambiar el modelo (por defecto `claude-sonnet-5-5`).
5. **Redeploy** (Deployments → ⋯ → Redeploy) para que tome las variables. Listo.

Sin `ANTHROPIC_API_KEY` la app funciona igual, pero los ítems se agregan a mano.

### Alternativa con la terminal
```bash
npm i -g vercel
vercel          # primer deploy
# conecta Upstash Redis desde el dashboard y agrega ANTHROPIC_API_KEY
vercel --prod
```

## Probar en tu computador
```bash
node dev-server.js       # http://localhost:3000  (guarda las mesas en memoria)
ANTHROPIC_API_KEY=sk-... node dev-server.js   # con escaneo
npm test                 # pruebas del cálculo
```

## Cómo funciona
- `api/mesa.js`: crea mesas, aplica cambios y responde al sondeo cada 2 s. Cada cambio se guarda con control de versión (script Lua en Redis), así dos personas tocando a la vez no se pisan.
- `api/scan.js`: envía las fotos (redimensionadas en el celular) a Claude y devuelve los ítems en JSON. Solo funciona para mesas existentes, para que nadie use tu clave desde afuera.
- `public/reducer.js`: reglas de cada cambio (las mismas en el servidor y en el celular, para que todo se vea al instante).
- `public/calc.js`: reparto, propina, descuento, redondeo a pesos sin perder ni sobrar un peso, y mínimo de transferencias.
- Las mesas expiran a los 14 días. No hay cuentas de usuario: quien tiene el código puede entrar.
