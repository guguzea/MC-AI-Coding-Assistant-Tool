// 夹具：模拟「挂载行还在」的现场（驱动 register() 调用没撤）。
package com.example;

import com.example.playtest.PlaytestQaDriver;

public final class BaseModClient {
    public static void onInitializeClient() {
        PlaytestQaDriver.register();
    }
}
