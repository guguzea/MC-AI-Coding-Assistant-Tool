// Synthetic offline JVM/JAR test data, not a Minecraft or third-party binary.
// Class file layout: JVMS §4.1, with one private int field and no executable methods.
// ZIP records are UTF-8, stored (no compression), with real CRCs and a central directory.
import { writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";

export const fixtureClass = "dev.mcskill.fixture.CliTarget";
const internal = fixtureClass.replaceAll(".", "/");
const u2 = v => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
const utf = value => {
  const body = Buffer.from(value);
  return Buffer.concat([Buffer.of(1), u2(body.length), body]);
};
const target = Buffer.concat([
  Buffer.from("cafebabe00000034", "hex"), // Java 8, minor 0.
  u2(7), utf(internal), Buffer.of(7), u2(1), utf("java/lang/Object"), Buffer.of(7), u2(3),
  utf("fixtureValue"), utf("I"),
  u2(0x0021), u2(2), u2(4), u2(0), // class, superclass and no interfaces.
  u2(1), u2(2), u2(5), u2(6), u2(0), // private int fixtureValue, no field attributes.
  u2(0), u2(0), // no methods or class attributes.
]);

export function writeCliFixtureJar(file) {
  const entries = [
    [internal + ".class", target],
    ["fabric.mod.json", Buffer.from(JSON.stringify({ schemaVersion: 1, id: "mc_skill_cli_fixture", version: "1.0.0" }))],
  ];
  const locals = [], central = [];
  let offset = 0;
  for (const [key, bytes] of entries) {
    const name = Buffer.from(key);
    const crc = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, bytes);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(bytes.length, 20);
    record.writeUInt32LE(bytes.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, name);
    offset += local.length + name.length + bytes.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(file, Buffer.concat([...locals, directory, end]));
  return file;
}
