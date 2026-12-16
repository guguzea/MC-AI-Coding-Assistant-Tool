import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, deflateSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const server = dirname(fileURLToPath(import.meta.url));
const byte = (...v) => Buffer.from(v);
const i16 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64BE(v); return b; };
const str = (s) => Buffer.concat([i16(Buffer.byteLength(s)), Buffer.from(s)]);
const tag = (type, key, value) => Buffer.concat([byte(type), str(key), value]);
const compound = (...tags) => Buffer.concat([...tags, byte(0)]);
const sample = (version, energy, machine, entity) => Buffer.concat([
  byte(10), str(""), compound(tag(3, "DataVersion", i32(version)),
    tag(10, "data", compound(
      ...(energy ? [energy] : []),
      tag(4, "ticks", i64(9223372036854775806n)),
      tag(9, "levels", Buffer.concat([byte(3), i32(2), i32(0), i32(33)])),
      tag(8, "machine", str(machine)),
      ...(entity ? [tag(8, "id", str(entity))] : []),
    )),
  ),
]);
const energy = (n) => tag(3, "energy", i32(n));
const base = {workflow:"save-compatibility", oldSaveSample:"old.nbt", newSaveSample:"new.nbt", saveRulesPath:"rules.json"};
const ruleSpec = {
  schema:"mc-skill/save-compatibility@1", kind:"saved_data",
  source:{minecraftVersion:"1.20.1",dataVersion:3465}, target:{minecraftVersion:"1.21.1",dataVersion:3955},
  rules:[
    {op:"preserve",oldPath:["energy"]}, {op:"preserve",oldPath:["ticks"]}, {op:"preserve",oldPath:["levels"]},
    {op:"id_rename",oldPath:["machine"],oldId:"example:old_machine",newId:"example:machine"},
  ],
};
test("old-save compatibility through the actual CLI and MCP stdio", {timeout:120_000}, async (t) => {
  const tempParent = realpathSync(tmpdir());
  const outer = mkdtempSync(join(tempParent, "mc-save-compat-test-"));
  const root = join(outer, "fixtures"), sibling = join(outer, "sibling");
  mkdirSync(root); mkdirSync(sibling);
  const env = {...process.env, TEMP:outer, TMP:outer, MC_SKILL_CACHE:join(outer,"cache"),
    MC_SKILL_SAVE_FIXTURE_ROOT:root, MC_SKILL_SKIP_DOWNLOAD:"1", MC_SKILL_SKIP_DATA_DOWNLOAD:"1", NO_UPDATE_NOTIFIER:"1"};
  const inputs = new Map();
  const put = (file, value) => {
    const buffer = Buffer.from(value);
    const full = join(root, file);
    inputs.set(full, buffer);
    writeFileSync(full, buffer);
  };
  const cli = (args, verdict, overrides = {}) => {
    const run = spawnSync(process.execPath, [join(server,"dist","cli.js"), "validate_project",
      ...Object.entries(args).map(([key,value]) => "--"+key+"="+value)], {
      cwd:server, env:{...env, ...overrides}, encoding:"utf8", timeout:15_000, windowsHide:true,
    });
    assert.equal(run.error, undefined);
    assert.equal(run.status, verdict === "passed" ? 0 : 1, run.stdout+"\n"+run.stderr);
    const out = JSON.parse(run.stdout);
    assert.equal(out.success, verdict === "passed");
    assert.equal(out.result.verdict, verdict);
    return out.result;
  };
  const transport = new StdioClientTransport({command:process.execPath,args:[join(server,"dist","index.js")],cwd:server,env,stderr:"pipe"});
  const client = new Client({name:"save-compat-fixture",version:"1"},{capabilities:{}});
  let connected = false;
  try {
    const old = sample(3465, energy(321), "example:old_machine");
    const next = (e) => sample(3955, e, "example:machine");
    put("old.nbt", gzipSync(old));
    put("new.nbt",deflateSync(next(energy(321))));
    put("rules.json",JSON.stringify(ruleSpec));
    put("missing.nbt",next(null));
    put("zero.nbt",next(energy(0)));
    put("type.nbt",next(tag(2,"energy",i16(321))));
    put("wrong-version.nbt",sample(3465,energy(321),"example:machine"));
    put("bad-gzip.nbt",byte(31,139,8,0));
    put("bad-zlib.nbt",deflateSync(next(energy(321))).subarray(0,-4));
    put("bad-format.nbt",byte(10,0,0));
    put("oversized.nbt",Buffer.alloc(2*1024*1024+1));
    put("none.json",JSON.stringify({...ruleSpec,rules:[]}));
    put("unknown-baseline.json",JSON.stringify({...ruleSpec,rules:[{op:"preserve",oldPath:["no_baseline"]}]}));
    put("wrong-old-id.json",JSON.stringify({...ruleSpec,rules:[{...ruleSpec.rules[3],oldId:"example:other_machine"}]}));
    put("undeclared-rename.json",JSON.stringify({...ruleSpec,rules:[{op:"preserve",oldPath:["machine"]}]}));
    put("entity-old.nbt",sample(3465,energy(321),"example:old_machine","example:old_entity"));
    put("entity-new.nbt",sample(3955,energy(321),"example:machine","example:new_entity"));
    put("entity.json",JSON.stringify({...ruleSpec,kind:"block_entity",rules:[
      {op:"id_rename",oldPath:["id"],oldId:"example:old_entity",newId:"example:new_entity"},
    ]}));
    writeFileSync(join(sibling,"outside.nbt"),old);
    const expansion = join(sibling,"payload.txt");
    writeFileSync(expansion,"old.nbt");
    let link = false;
    try {
      symlinkSync(sibling,join(root,"linked"),process.platform === "win32" ? "junction" : "dir");
      link = true;
    } catch (error) {
      if (!["EPERM","EACCES","ENOSYS","ENOTSUP"].includes(error.code)) throw error;
      t.diagnostic("Junction test unavailable ("+error.code+"); lexical sibling and absolute boundary cases still required.");
    }
    const expectedFiles = readdirSync(root).sort();
    const passed = cli(base,"passed");
    assert.deepEqual(passed.checks.map(c => c.status),["preserved","preserved","preserved","migrated"]);
    assert.equal(passed.evidence.source.compression,"gzip");
    assert.equal(passed.evidence.target.compression,"zlib");
    assert.equal(cli({...base,oldSaveSample:"entity-old.nbt",newSaveSample:"entity-new.nbt",saveRulesPath:"entity.json"},"passed").checks[0].status,"migrated");
    for (const [file, code] of [["missing.nbt","NEW_KEY_MISSING"],["zero.nbt","VALUE_CHANGED"],["type.nbt","TYPE_CHANGED"]]) {
      assert.equal(cli({...base,newSaveSample:file},"failed").checks[0].code,code);
    }
    assert.equal(cli({...base,newSaveSample:"wrong-version.nbt"},"failed").code,"DATA_VERSION_MISMATCH");
    assert.equal(cli({...base,newSaveSample:"bad-gzip.nbt"},"unverified").code,"NBT_COMPRESSION");
    assert.equal(cli({...base,newSaveSample:"bad-zlib.nbt"},"unverified").code,"NBT_COMPRESSION");
    assert.equal(cli({...base,saveRulesPath:"unknown-baseline.json"},"unverified").checks[0].code,"OLD_KEY_NOT_FOUND");
    assert.equal(cli({...base,saveRulesPath:"wrong-old-id.json"},"unverified").checks[0].code,"OLD_ID_NOT_MATCHED");
    assert.equal(cli({...base,saveRulesPath:"undeclared-rename.json"},"failed").checks[0].code,"VALUE_CHANGED");
    assert.equal(cli({...base,newSaveSample:"bad-format.nbt"},"unverified").code,"NBT_FORMAT");
    assert.equal(cli({...base,newSaveSample:"oversized.nbt"},"unverified").code,"FIXTURE_SIZE_OR_LINK");
    cli({...base,saveRulesPath:"none.json"},"missing_prerequisite");
    cli({...base,saveRulesPath:"absent.json"},"missing_prerequisite");
    cli(base,"missing_prerequisite",{MC_SKILL_SAVE_FIXTURE_ROOT:""});
    cli({...base,oldSaveSample:"../sibling/outside.nbt"},"missing_prerequisite");
    cli({...base,oldSaveSample:join(sibling,"outside.nbt")},"missing_prerequisite");
    if(link) cli({...base,oldSaveSample:"linked/outside.nbt"},"missing_prerequisite");
    cli({...base,oldSaveSample:"@"+expansion},"missing_prerequisite");
    const prohibited = spawnSync(process.execPath,[join(server,"dist","cli.js"),"validate_project",
      "--workflow=save-compatibility","--newSaveSample=new.nbt","--saveRulesPath=rules.json",
      "--file","oldSaveSample="+expansion],{cwd:server,env,encoding:"utf8",timeout:15_000,windowsHide:true});
    assert.equal(prohibited.error, undefined);
    assert.ok(prohibited.status === 1 || prohibited.status === 2, prohibited.stdout+"\n"+prohibited.stderr);
    assert.equal(JSON.parse(prohibited.stdout).success,false);

    await client.connect(transport);
    connected = true;
    const mcp = async (args, verdict) => {
      const out = await client.callTool({name:"validate_project",arguments:args});
      assert.equal(Boolean(out.isError), verdict !== "passed");
      const payload = JSON.parse(out.content.find(c => c.type === "text").text);
      assert.equal(payload.verdict,verdict);
      return payload;
    };
    assert.deepEqual((await mcp(base,"passed")).checks,passed.checks);
    await mcp({...base,newSaveSample:"zero.nbt"},"failed");
    await mcp({...base,newSaveSample:"bad-gzip.nbt"},"unverified");
    await mcp({...base,oldSaveSample:"../sibling/outside.nbt"},"missing_prerequisite");
    if(link) await mcp({...base,oldSaveSample:"linked/outside.nbt"},"missing_prerequisite");
    assert.deepEqual(readdirSync(root).sort(),expectedFiles);
    assert.deepEqual(readFileSync(join(sibling,"outside.nbt")),old);
    for(const [file, expected] of inputs) assert.deepEqual(readFileSync(file),expected);
  } finally {
    if(connected) await client.close();
    else await transport.close();
    const cleanup = realpathSync(outer);
    assert.equal(dirname(cleanup), tempParent);
    assert.equal(cleanup, outer);
    assert.match(basename(cleanup), /^mc-save-compat-test-[a-zA-Z0-9]+$/);
    rmSync(cleanup,{recursive:true,force:true});
  }
});
