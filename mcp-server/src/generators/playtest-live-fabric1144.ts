import { renderFabricLive1165, renderFabric1165Entry } from "./playtest-live-fabric1165.js";

export const FABRIC1144_PLAYTEST_LOADER = "0.10.5+build.213";
export function yarn1144FrameWorld(sessionId: string) {
  return {schema:"mc-skill/yarn1144-private-frame-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

export function renderFabricLive1144(base: string): string {
  let source = renderFabricLive1165(base);
  const replace = (before: string, after: string) => {
    if (source.split(before).length !== 2) throw new Error("Expected unique legacy Yarn 1.14.4 anchor: "+before.slice(0,80));
    source = source.replace(before,after);
  };
  replace("import net.minecraft.client.option.KeyBinding;", "import net.minecraft.client.options.KeyBinding;");
  replace("import java.io.*;",[
    "import java.io.*;",
    "import java.lang.invoke.MethodHandle;",
    "import java.lang.invoke.MethodHandles;",
    "import java.lang.reflect.Field;",
    "import java.lang.reflect.Modifier;",
  ].join("\n"));
  replace("String selectedKey;", "InputUtil.KeyCode selectedKey;");
  replace("client.getWindow()==null", "client.window==null");
  replace("client.getWindow().getHandle()", "client.window.getHandle()");
  replace("client.player.getX(),client.player.getY(),client.player.getZ()", "client.player.x,client.player.y,client.player.z");
  replace("YarnOwnedKey1165 keys=new YarnOwnedKey1165()", "YarnOwnedKey1144 keys=new YarnOwnedKey1144()");
  replace("server.getSavePath(net.minecraft.util.WorldSavePath.ROOT).toRealPath()",
    "server.getWorld(net.minecraft.world.dimension.DimensionType.OVERWORLD).getSaveHandler().getWorldDir().toPath().toRealPath()");
  replace("mc-skill/yarn1165-private-frame-world@1","mc-skill/yarn1144-private-frame-world@1");
  replace(String.raw`      if (next.isUnbound()) return false;
      String binding=next.getBoundKeyTranslationKey();
      InputUtil.Key actual=InputUtil.fromTranslationKey(binding);
      if (actual.getCategory()!=InputUtil.Type.KEYSYM || actual.getCode()<=0 ||
          InputUtil.isKeyPressed(firstWindow,actual.getCode())) return false;
      for(KeyBinding other:client.options.keysAll)
        if(other!=next && binding.equals(other.getBoundKeyTranslationKey())) return false;`,
    String.raw`      InputUtil.KeyCode binding=YarnOwnedKey1144.bound(next);
      if (binding==null || binding==InputUtil.UNKNOWN_KEYCODE) return false;
      int code=binding.getKeyCode();
      // Exact Yarn 1.14.4 getKeyCode(code,0) returns canonical KEYSYM for code != -1.
      if (code<=0 || binding!=InputUtil.getKeyCode(code,0) || InputUtil.isKeyPressed(firstWindow,code)) return false;
      for(KeyBinding other:client.options.keysAll)
        if(other!=next && binding==YarnOwnedKey1144.bound(other)) return false;`);
  const marker="final class YarnOwnedKey1165 {";
  if(source.split(marker).length!==2) throw new Error("Expected exact predecessor owned key adapter");
  return source.slice(0,source.indexOf(marker))+String.raw`final class YarnOwnedKey1144 {
  // Exact Yarn 1.14.4+build.18 owner class_304; no global map, lookup guesses or press counter.
  private static final MethodHandle SET=find(true,Boolean.TYPE,"pressed","field_1653");
  private static final MethodHandle KEY=find(false,InputUtil.KeyCode.class,"keyCode","field_1655");
  private KeyBinding owned;
  private boolean revoked;
  private static MethodHandle find(boolean setter,Class<?> type,String named,String intermediary){
    try{
      Field field=null;
      for(String candidate:new String[]{named,intermediary}){
        try{
          Field next=KeyBinding.class.getDeclaredField(candidate);
          int flags=next.getModifiers();
          if(field!=null || next.getType()!=type || !Modifier.isPrivate(flags) || Modifier.isStatic(flags) || Modifier.isFinal(flags)) return null;
          field=next;
        }catch(NoSuchFieldException absent){}
      }
      if(field==null)return null;
      field.setAccessible(true);
      return setter ? MethodHandles.lookup().unreflectSetter(field) : MethodHandles.lookup().unreflectGetter(field);
    }catch(IllegalAccessException|RuntimeException denied){return null;}
  }
  static InputUtil.KeyCode bound(KeyBinding binding){
    if(KEY==null || SET==null || binding==null)return null;
    try{return (InputUtil.KeyCode)KEY.invokeExact(binding);}
    catch(Error fatal){throw fatal;}
    catch(Throwable failure){throw new IllegalStateException("Validated binding getter failed",failure);}
  }
  boolean revoked(){return revoked;}
  boolean mappingMatches(InputUtil.KeyCode initial){return owned!=null && initial==bound(owned);}
  boolean hold(KeyBinding next){
    if(revoked || owned!=null || bound(next)==null || next.isPressed()) return false;
    write(next,true);owned=next;return true;
  }
  void release(){if(owned!=null){write(owned,false);owned=null;}}
  void revoke(){revoked=true;release();}
  private static void write(KeyBinding binding,boolean pressed){
    try{SET.invokeExact(binding,pressed);}
    catch(Error fatal){throw fatal;}
    catch(Throwable failure){throw new IllegalStateException("Validated pressed field setter failed",failure);}
  }
}
`;
}

export const renderFabric1144Entry=renderFabric1165Entry;
