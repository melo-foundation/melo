#pragma once

class QJSEngine;
class QString;

void meloRegisterPluginEngine(QJSEngine* engine);
void meloUnregisterPluginEngine(QJSEngine* engine);

bool meloPluginJsOnStack();

bool meloPluginMayTrigger(const QString& method);

bool meloRefusePluginCall(const QString& method);

QJSEngine* meloValueEngine(const class QJSValue& value);

bool meloRefuseFromPlugin(const char* what);
