#pragma once
#include <QJSEngine>
#include <QJSValue>
#include <QJsonArray>
#include <QJsonObject>
#include <QMetaProperty>
#include <QVariant>

inline QVariant unwrapJs(const QVariant& v) {
    if (v.canConvert<QJSValue>()) return v.value<QJSValue>().toVariant();
    return v;
}

inline QJsonValue jsonOf(const QVariant& raw) {
    const QVariant v = unwrapJs(raw);
    const QMetaType type = v.metaType();
    if ((type.flags() & QMetaType::IsGadget) && type.metaObject()) {
        const QMetaObject* mo = type.metaObject();
        QJsonObject o;
        for (int i = 0; i < mo->propertyCount(); ++i)
            o.insert(QString::fromLatin1(mo->property(i).name()), jsonOf(mo->property(i).readOnGadget(v.constData())));
        return o;
    }
    if (type.id() == QMetaType::QVariantMap) {
        const QVariantMap m = v.toMap();
        QJsonObject o;
        for (auto it = m.cbegin(); it != m.cend(); ++it) o.insert(it.key(), jsonOf(it.value()));
        return o;
    }
    if (type.id() == QMetaType::QVariantList) {
        QJsonArray a;
        for (const QVariant& x : v.toList()) a.append(jsonOf(x));
        return a;
    }
    return QJsonValue::fromVariant(v);
}

inline QJsonObject rpcParams(const QVariantMap& params) {
    return jsonOf(params).toObject();
}

inline QJSValue rpcAnswer(QJSEngine* e, const QJsonObject& reply) {
    return e->toScriptValue(reply);
}
