/** Legacy game-bundled Gson 2.10 lacks Strictness. Check flat wire syntax before using its token reader. */
export function useLegacyLiveWireParser(source: string): string {
  const start="  static Map<String,String> read(Path file)";
  const reader="      try (var r=new JsonReader(new StringReader(text))) {";
  const strict="r.setStrictness(Strictness.STRICT);";
  const oldImport="import com.google.gson.Strictness;\n";
  for (const needed of [start,reader,strict,oldImport])
    if (!source.includes(needed)) throw new Error("Missing legacy live mailbox adaptation point: "+needed);
  return source.replace(oldImport,"").replace(strict,"r.setLenient(false);")
    .replace(reader,"      if (!FlatMailbox.accepts(text)) return null;\n"+reader)
    .replace(start,flatSyntax+"\n"+start);
}

// These are roots, not attacker-controlled regexp patterns: bounded, iterative progress per byte.
// Inner values are only strings or exact, non-negative integers. No comments, duplicate field
// normalization, floating/scientific notation, arrays or nested JSON. Name/type/duplicate and
// 53-bit checks still run in the shared reader after this complete lexical check.
const flatSyntax=String.raw`  private static final class FlatMailbox {
    final String s;
    int i;
    FlatMailbox(String s) { this.s=s; }
    static boolean accepts(String s) { return new FlatMailbox(s).object(); }
    char peek() { return i<s.length() ? s.charAt(i) : '\0'; }
    void space() { while (i<s.length()) { char c=peek(); if(c!=' '&&c!='\t'&&c!='\n'&&c!='\r') break; i++; } }
    boolean take(char ch) { if (peek()!=ch) return false; i++; return true; }
    boolean object() {
      space();
      if (!take('{')) return false;
      space();
      if (take('}')) { space(); return i==s.length(); }
      do {
        space(); if (!str()) return false;
        space(); if (!take(':')) return false;
        space(); if (!(peek()=='"' ? str() : unsigned())) return false;
        space();
        if (take('}')) { space(); return i==s.length(); }
      } while (take(','));
      return false;
    }
    boolean str() {
      if (!take('"')) return false;
      while (i<s.length()) {
        char c=s.charAt(i++);
        if (c=='"') return true;
        if (c<32) return false;
        if (c!='\\') continue;
        if (i>=s.length()) return false;
        c=s.charAt(i++);
        if (c=='u') {
          for(int n=0;n<4;n++) {
            char h=peek();
            if (!digit(h)&&!(h>='A'&&h<='F')&&!(h>='a'&&h<='f')) return false;
            i++;
          }
        } else if ("\"\\/bfnrt".indexOf(c)<0) return false;
      }
      return false;
    }
    boolean unsigned() {
      if (take('0')) return !digit(peek());
      if (!digit(peek())) return false;
      do { i++; } while (digit(peek()));
      return true;
    }
    static boolean digit(char c) { return c>='0'&&c<='9'; }
  }
`;
