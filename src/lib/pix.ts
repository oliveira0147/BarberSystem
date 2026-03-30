function pad2(n: number) {
  return n.toString().padStart(2, "0");
}

function id(id: string, value: string) {
  const len = pad2(Buffer.from(value, "utf8").length);
  return `${id}${len}${value}`;
}

function formatAmount(cents: number) {
  const v = (cents / 100).toFixed(2);
  return v;
}

function crc16ccitt(payload: string) {
  let crc = 0xffff;
  const bytes = Buffer.from(payload, "utf8");
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) {
        crc = (crc << 1) ^ 0x1021;
      } else {
        crc <<= 1;
      }
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildPixBRCode(params: {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  txid: string;
  amountCents: number;
  description?: string;
}) {
  const gui = id("00", "br.gov.bcb.pix");
  const key = id("01", params.pixKey);
  const desc = params.description ? id("02", params.description) : "";
  const mai = id("26", `${gui}${key}${desc}`);
  const mcc = id("52", "0000");
  const cur = id("53", "986");
  const amt = id("54", formatAmount(params.amountCents));
  const cty = id("58", "BR");
  const mna = id("59", params.merchantName.substring(0, 25));
  const mci = id("60", params.merchantCity.substring(0, 15));
  const add = id("62", id("05", params.txid.substring(0, 25)));
  const pfi = id("00", "01");
  const base = `${pfi}${mai}${mcc}${cur}${amt}${cty}${mna}${mci}${add}`;
  const crcInput = `${base}6304`;
  const crc = crc16ccitt(crcInput);
  const out = `${base}63${pad2(2)}${crc}`;
  return out;
}
