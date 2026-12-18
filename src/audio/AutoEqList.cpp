#include "AutoEqList.h"

#include <QFontMetricsF>
#include <QRegularExpression>
#include <chrono>
#include <cmath>

namespace {

const QString kPrefix = QStringLiteral("autoeq:");

QString field(const QVariantMap& row, const char* key) { return row.value(QLatin1String(key)).toString(); }

}

AutoEqList::AutoEqList(QObject* parent) : QAbstractListModel(parent) {}

AutoEqList::~AutoEqList()
{
    if (pending_.valid())
        pending_.wait();
}

std::shared_ptr<const AutoEqList::Headphones> AutoEqList::build()
{
    auto h = std::make_shared<Headphones>();
    h->held = AutoEqLibrary::held();
    h->entries = *h->held;
    const QList<AutoEqEntry>& e = h->entries;
    h->subs.reserve(e.size());
    h->search.reserve(e.size());
    const auto sameSource = [&e](qsizetype i, qsizetype j) {
        return j >= 0 && j < e.size() && e[i].name == e[j].name && e[i].source == e[j].source;
    };
    for (qsizetype i = 0; i < e.size(); ++i) {
        const QString sub = sameSource(i, i - 1) || sameSource(i, i + 1) ? e[i].source + QStringLiteral(" · ") + e[i].rig
                                                                          : e[i].source;
        h->subs.append(sub);
        h->search.append(QString(e[i].name + u' ' + sub).toLower());
    }
    return h;
}

void AutoEqList::prepare()
{
    dropRead_ = 0;
    if (rows_ || pending_.valid())
        return;
    const int read = ++read_;
    pending_ = std::async(std::launch::async, [this, read] {
        auto rows = build();
        QMetaObject::invokeMethod(this, [this, read] {
            if (read == read_ && pending_.valid()) {
                pending_.wait();
                if (dropRead_ == read) {
                    pending_ = {};
                    dropRead_ = 0;
                }
            }
            emit readFinished();
        }, Qt::QueuedConnection);
        return rows;
    });
}

void AutoEqList::release()
{
    if (pending_.valid()) {
        if (pending_.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
            pending_ = {};
        else
            dropRead_ = read_;
    }
    if (!rows_ && !filtered_)
        return;
    filtered_ = false;
    refilter();
    rows_.reset();
    widest_.clear();
}

const AutoEqList::Headphones& AutoEqList::headphones()
{
    dropRead_ = 0;
    if (!rows_)
        rows_ = pending_.valid() ? pending_.get() : build();
    return *rows_;
}

int AutoEqList::rowCount(const QModelIndex& parent) const
{
    return parent.isValid() ? 0 : int(headShown_.size() + shown_.size() + tailShown_.size());
}

QVariant AutoEqList::data(const QModelIndex& index, int role) const
{
    qsizetype r = index.row();
    if (!index.isValid() || r < 0)
        return {};
    const auto fromMap = [role](const QVariantMap& row) -> QVariant {
        switch (role) {
        case ValueRole: return field(row, "value");
        case LabelRole: return field(row, "label");
        case SubRole: return field(row, "sub");
        default: return {};
        }
    };
    if (r < headShown_.size())
        return fromMap(head_.at(headShown_.at(r)).toMap());
    r -= headShown_.size();
    if (r < shown_.size()) {
        const qsizetype i = shown_.at(r);
        switch (role) {
        case ValueRole: return kPrefix + rows_->entries.at(i).key;
        case LabelRole: return rows_->entries.at(i).name;
        case SubRole: return rows_->subs.at(i);
        default: return {};
        }
    }
    r -= shown_.size();
    if (r < tailShown_.size())
        return fromMap(tail_.at(tailShown_.at(r)).toMap());
    return {};
}

QHash<int, QByteArray> AutoEqList::roleNames() const
{
    return {{ValueRole, "value"}, {LabelRole, "label"}, {SubRole, "sub"}};
}

void AutoEqList::setHead(const QVariantList& rows)
{
    if (rows == head_)
        return;
    head_ = rows;
    ++revision_;
    widest_.clear();
    refilter();
    emit rowsChanged();
}

void AutoEqList::setTail(const QVariantList& rows)
{
    if (rows == tail_)
        return;
    tail_ = rows;
    ++revision_;
    widest_.clear();
    refilter();
    emit rowsChanged();
}

bool AutoEqList::matches(const QVariantMap& row) const
{
    const QString hay = (field(row, "label") + u' ' + field(row, "value") + u' ' + field(row, "sub")).toLower();
    for (const QString& w : words_)
        if (!hay.contains(w))
            return false;
    return true;
}

void AutoEqList::refilter()
{
    const int was = rowCount();
    beginResetModel();
    headShown_.clear();
    tailShown_.clear();
    for (qsizetype i = 0; i < head_.size(); ++i)
        if (matches(head_.at(i).toMap()))
            headShown_.append(int(i));
    for (qsizetype i = 0; i < tail_.size(); ++i)
        if (matches(tail_.at(i).toMap()))
            tailShown_.append(int(i));
    shown_.clear();
    if (filtered_) {
        const QStringList& search = rows_->search;
        shown_.reserve(search.size());
        for (qsizetype i = 0; i < search.size(); ++i) {
            bool all = true;
            for (const QString& w : words_)
                if (!(all = search.at(i).contains(w)))
                    break;
            if (all)
                shown_.append(int(i));
        }
    }
    endResetModel();
    if (rowCount() != was)
        emit countChanged();
}

void AutoEqList::filter(const QString& text)
{
    static const QRegularExpression space(QStringLiteral(R"(\s+)"));
    headphones();
    filtered_ = true;
    words_ = text.toLower().split(space, Qt::SkipEmptyParts);
    refilter();
}

QString AutoEqList::valueAt(int row) const
{
    return data(index(row), ValueRole).toString();
}

int AutoEqList::indexOf(const QString& value) const
{
    int r = 0;
    for (int i : headShown_) {
        if (field(head_.at(i).toMap(), "value") == value)
            return r;
        ++r;
    }
    if (value.startsWith(kPrefix)) {
        const QStringView key = QStringView(value).mid(kPrefix.size());
        for (int i : shown_) {
            if (rows_->entries.at(i).key == key)
                return r;
            ++r;
        }
    } else {
        r += int(shown_.size());
    }
    for (int i : tailShown_) {
        if (field(tail_.at(i).toMap(), "value") == value)
            return r;
        ++r;
    }
    return -1;
}

QString AutoEqList::labelOf(const QString& value) const
{
    for (const QVariantList* rows : {&head_, &tail_})
        for (const QVariant& v : *rows) {
            const QVariantMap row = v.toMap();
            if (field(row, "value") == value)
                return field(row, "label");
        }
    if (!value.startsWith(kPrefix))
        return {};
    const qsizetype a = value.indexOf(u'/', kPrefix.size());
    const qsizetype b = a < 0 ? -1 : value.indexOf(u'/', a + 1);
    return b < 0 ? QString() : value.mid(b + 1);
}

qreal AutoEqList::widest(const QFont& label, const QFont& sub)
{
    const QString cacheKey = label.key() + u'|' + sub.key();
    if (const auto it = widest_.constFind(cacheKey); it != widest_.cend())
        return *it;
    const Headphones& h = headphones();
    const QFontMetricsF lm(label), sm(sub);
    QHash<QString, qreal> subW;
    const auto subWidth = [&](const QString& s) {
        auto it = subW.find(s);
        if (it == subW.end())
            it = subW.insert(s, std::ceil(sm.horizontalAdvance(s)));
        return *it;
    };
    const auto exact = [&](const QString& l, const QString& s) { return std::ceil(lm.horizontalAdvance(l)) + subWidth(s); };

    qreal best = 0;
    for (const QVariantList* rows : {&head_, &tail_})
        for (const QVariant& v : *rows) {
            const QVariantMap row = v.toMap();
            best = std::max(best, exact(field(row, "label"), field(row, "sub")));
        }

    QHash<char16_t, qreal> advance;
    const auto bound = [&](const QString& l) {
        qreal w = 0;
        for (const QChar c : l) {
            auto it = advance.find(c.unicode());
            if (it == advance.end())
                it = advance.insert(c.unicode(), lm.horizontalAdvance(c));
            w += *it;
        }
        return w * 1.05 + 2;
    };
    QList<qreal> bounds;
    bounds.reserve(h.entries.size());
    qsizetype top = -1;
    for (qsizetype i = 0; i < h.entries.size(); ++i) {
        bounds.append(bound(h.entries.at(i).name) + subWidth(h.subs.at(i)));
        if (top < 0 || bounds.last() > bounds.at(top))
            top = i;
    }
    if (top >= 0)
        best = std::max(best, exact(h.entries.at(top).name, h.subs.at(top)));
    for (qsizetype i = 0; i < h.entries.size(); ++i)
        if (bounds.at(i) > best)
            best = std::max(best, exact(h.entries.at(i).name, h.subs.at(i)));
    widest_.insert(cacheKey, best);
    return best;
}
