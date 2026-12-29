# 反射调用（@JavascriptInterface）的方法名与签名不能被 R8 混淆或裁剪
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
