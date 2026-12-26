/**
 * Copyright (C) 2021-2023 Thomas Weber
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as
 * published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import Search from './search';
import importedAddons from '../generated/addon-manifests';
import messagesByLocale from '../generated/l10n-settings-entries';
import settingsTranslationsEnglish from './en.json';
import settingsTranslationsOther from './translations.json';
import upstreamMeta from '../generated/upstream-meta.json';
import {detectLocale} from '../../lib/utils/detect-locale';
import SettingsStore from '../settings-store-singleton';
import Channels from '../channels';
import CustomPlugins from '../custom-plugins';
import {readPluginZip, readPluginFiles} from '../custom-plugin-package';
import extensionImage from './icons/extension.svg';
import brushImage from './icons/brush.svg';
import undoImage from './icons/undo.svg';
import expandImageBlack from './icons/expand.svg';
import infoImage from './icons/info.svg';
import TWFancyCheckbox from '../../components/tw-fancy-checkbox/checkbox.jsx';
import styles from './settings.css';
import {detectTheme} from '../../lib/themes/themePersistance.js';
import {applyGuiColors} from '../../lib/themes/guiHelpers.js';
import {APP_NAME, FEEDBACK_URL} from '../../lib/constants/brand.js';
import '../../lib/normalize.css';

/* eslint-disable no-alert */
/* eslint-disable no-console */
/* eslint-disable react/no-multi-comp */
/* eslint-disable react/jsx-no-bind */

const locale = detectLocale(Object.keys(messagesByLocale));
document.documentElement.lang = locale;

const addonTranslations = messagesByLocale[locale] ? messagesByLocale[locale]() : {};

const settingsTranslations = settingsTranslationsEnglish;
if (locale !== 'en') {
    const messages = settingsTranslationsOther[locale] || settingsTranslationsOther[locale.split('-')[0]];
    if (messages) {
        Object.assign(settingsTranslations, messages);
    }
}

document.title = `${settingsTranslations.title} - ${APP_NAME}`;
const theme = detectTheme();
applyGuiColors(theme);

let _throttleTimeout;
const postThrottledSettingsChange = store => {
    if (_throttleTimeout) {
        clearTimeout(_throttleTimeout);
    }
    _throttleTimeout = setTimeout(() => {
        Channels.changeChannel.postMessage({
            version: upstreamMeta.commit,
            store
        });
    }, 100);
};

const NATIVISED_ADDONS = new Set([
    'remove-curved-stage-border',
    'hide-delete-button',
    'remove-extension-button',
    'tw-remove-backpack',
    'tab-styles',
    'window-theme'
]);

const filterAddonsBySupport = () => {
    const supported = {};
    const unsupported = {};
    for (const [id, manifest] of Object.entries(importedAddons)) {
        if (NATIVISED_ADDONS.has(id)) {
            continue;
        }
        if (manifest.unsupported) {
            unsupported[id] = manifest;
        } else {
            supported[id] = manifest;
        }
    }
    return {
        supported,
        unsupported
    };
};
const {supported: supportedAddons, unsupported: unsupportedAddons} = filterAddonsBySupport();

const getAllTags = () => {
    const tags = new Set();
    for (const manifest of Object.values(supportedAddons)) {
        if (!Array.isArray(manifest.tags)) continue;
        for (const tag of manifest.tags) {
            tags.add(tag);
        }
    }
    return Array.from(tags).sort();
};
const allTags = getAllTags();

const getInitialSearch = () => {
    const hash = location.hash.substring(1);
    
    // If the query is an addon ID, it's a better user experience to show the name of the addon
    // in the search bar instead of a ID they won't understand.
    if (Object.prototype.hasOwnProperty.call(importedAddons, hash)) {
        const manifest = importedAddons[hash];
        return addonTranslations[`${hash}/@name`] || manifest.name;
    }

    return hash;
};

const clearHash = () => {
    // Don't want to insert unnecssary history entry
    // location.hash = ''; leaves a # in the URL
    if (location.hash !== '') {
        history.replaceState(null, null, `${location.pathname}${location.search}`);
    }
};

const CreditList = ({credits}) => (
    credits.map((author, index) => {
        const isLast = index === credits.length - 1;
        return (
            <span
                className={styles.credit}
                key={index}
            >
                {author.link ? (
                    <a
                        href={author.link}
                        target="_blank"
                        rel="noreferrer"
                    >
                        {author.name}
                    </a>
                ) : (
                    <span>
                        {author.name}
                    </span>
                )}
                {isLast ? null : ', '}
            </span>
        );
    })
);
CreditList.propTypes = {
    credits: PropTypes.arrayOf(PropTypes.shape({
        name: PropTypes.string,
        link: PropTypes.string
    }))
};

const TagFilter = ({tags, selectedTags, onTagToggle, onClearAll}) => {
    if (tags.length === 0) return null;
    
    return (
        <div className={styles.tagFilter}>
            <span className={styles.tagFilterLabel}>
                {settingsTranslations.filterByTags || 'Filter by tags:'}
            </span>
            <div className={styles.tagList}>
                {tags.map(tag => (
                    <button
                        key={tag}
                        className={classNames(styles.tagButton, {
                            [styles.tagButtonActive]: selectedTags.has(tag)
                        })}
                        onClick={() => onTagToggle(tag)}
                        aria-pressed={selectedTags.has(tag)}
                    >
                        {settingsTranslations[`tags.${tag}`] || tag}
                    </button>
                ))}
                {selectedTags.size > 0 && (
                    <button
                        className={styles.clearTagsButton}
                        onClick={onClearAll}
                        title={settingsTranslations.clearTagFilters || 'Clear filters'}
                    >
                        {'×'}
                    </button>
                )}
            </div>
        </div>
    );
};
TagFilter.propTypes = {
    tags: PropTypes.arrayOf(PropTypes.string).isRequired,
    selectedTags: PropTypes.instanceOf(Set).isRequired,
    onTagToggle: PropTypes.func.isRequired,
    onClearAll: PropTypes.func.isRequired
};

const Switch = ({onChange, value, ...props}) => (
    <button
        className={styles.switch}
        state={value ? 'on' : 'off'}
        role="checkbox"
        aria-checked={value ? 'true' : 'false'}
        tabIndex="0"
        onClick={() => onChange(!value)}
        {...props}
    />
);
Switch.propTypes = {
    onChange: PropTypes.func,
    value: PropTypes.bool
};

const Select = ({
    onChange,
    value,
    values
}) => (
    <div className={styles.select}>
        {values.map(potentialValue => {
            const id = potentialValue.id;
            const selected = id === value;
            return (
                <button
                    key={id}
                    onClick={() => onChange(id)}
                    className={classNames(styles.selectOption, {[styles.selected]: selected})}
                >
                    {potentialValue.name}
                </button>
            );
        })}
    </div>
);
Select.propTypes = {
    onChange: PropTypes.func,
    value: PropTypes.string,
    values: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string,
        name: PropTypes.string
    }))
};

const Tags = ({manifest}) => (
    <span className={styles.tagContainer}>
        {manifest.tags.includes('recommended') && (
            <span className={classNames(styles.tag, styles.tagRecommended)}>
                {settingsTranslations.tagRecommended}
            </span>
        )}
        {manifest.tags.includes('theme') && (
            <span className={classNames(styles.tag, styles.tagTheme)}>
                {settingsTranslations.tagTheme}
            </span>
        )}
        {manifest.tags.includes('beta') && (
            <span className={classNames(styles.tag, styles.tagBeta)}>
                {settingsTranslations.tagBeta}
            </span>
        )}
        {manifest.tags.includes('new') && (
            <span className={classNames(styles.tag, styles.tagNew)}>
                {settingsTranslations.tagNew}
            </span>
        )}
        {manifest.tags.includes('danger') && (
            <span className={classNames(styles.tag, styles.tagDanger)}>
                {settingsTranslations.tagDanger}
            </span>
        )}
        {manifest.tags.includes('astraeditor') && (
            <span className={classNames(styles.tag, styles.tagAstraEditor)}>
                {settingsTranslations.tagAstraEditor}
            </span>
        )}
        {manifest.tags.includes('poorlang') && (
            <span className={classNames(styles.tag, styles.tagPoorlang)}>
                {settingsTranslations.tagPoorlang}
            </span>
        )}
    </span>
);
Tags.propTypes = {
    manifest: PropTypes.shape({
        tags: PropTypes.arrayOf(PropTypes.string.isRequired).isRequired
    }).isRequired
};

class TextInput extends React.Component {
    constructor (props) {
        super(props);
        this.handleKeyPress = this.handleKeyPress.bind(this);
        this.handleFocus = this.handleFocus.bind(this);
        this.handleFlush = this.handleFlush.bind(this);
        this.handleChange = this.handleChange.bind(this);
        this.state = {
            value: null,
            focused: false
        };
    }
    handleKeyPress (e) {
        if (e.key === 'Enter') {
            this.handleFlush(e);
            e.target.blur();
        }
    }
    handleFocus () {
        this.setState({
            focused: true
        });
    }
    handleFlush (e) {
        this.setState({
            focused: false
        });
        if (this.state.value === null) {
            return;
        }
        if (this.props.type === 'number') {
            let value = +this.state.value;
            const min = e.target.min;
            const max = e.target.max;
            const step = e.target.step;
            if (min !== '') value = Math.max(min, value);
            if (max !== '') value = Math.min(max, value);
            if (step === '1') value = Math.round(value);
            this.props.onChange(value);
        } else {
            this.props.onChange(this.state.value);
        }
        this.setState({value: null});
    }
    handleChange (e) {
        e.persist();
        this.setState({value: e.target.value}, () => {
            // A change event can be fired when not focused by using the browser's number spinners
            if (!this.state.focused) {
                this.handleFlush(e);
            }
        });
    }
    render () {
        return (
            <input
                {...this.props}
                value={this.state.value === null ? this.props.value : this.state.value}
                onFocus={this.handleFocus}
                onBlur={this.handleFlush}
                onChange={this.handleChange}
                onKeyPress={this.handleKeyPress}
            />
        );
    }
}
TextInput.propTypes = {
    onChange: PropTypes.func.isRequired,
    type: PropTypes.string,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number])
};

const ColorInput = props => (
    <input
        type="color"
        id={props.id}
        value={props.value}
        onChange={props.onChange}
    />
);
ColorInput.propTypes = {
    id: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
    value: PropTypes.string.isRequired
};

const ResetButton = ({
    addonId,
    settingId,
    forTextInput
}) => (
    <button
        className={classNames(styles.button, styles.resetSettingButton)}
        onClick={() => SettingsStore.setAddonSetting(addonId, settingId, null)}
        title={settingsTranslations.reset}
        data-for-text-input={forTextInput}
    >
        <img
            src={undoImage}
            alt={settingsTranslations.reset}
            draggable={false}
        />
    </button>
);
ResetButton.propTypes = {
    addonId: PropTypes.string,
    settingId: PropTypes.string,
    forTextInput: PropTypes.bool
};

const Setting = ({
    addonId,
    setting,
    value,
    translations
}) => {
    if (!SettingsStore.evaluateCondition(addonId, setting.if)) {
        return null;
    }
    const settingId = setting.id;
    const settingName = (translations && translations[`@settings-name-${settingId}`]) ||
        addonTranslations[`${addonId}/@settings-name-${settingId}`] || setting.name;
    const uniqueId = `setting/${addonId}/${settingId}`;
    const label = (
        <label
            htmlFor={uniqueId}
            className={styles.settingLabel}
        >
            {settingName}
        </label>
    );
    return (
        <div
            className={styles.setting}
        >
            {setting.type === 'boolean' && (
                <React.Fragment>
                    {label}
                    <TWFancyCheckbox
                        id={uniqueId}
                        checked={value}
                        onChange={e => SettingsStore.setAddonSetting(addonId, settingId, e.target.checked)}
                    />
                </React.Fragment>
            )}
            {(setting.type === 'integer' || setting.type === 'positive_integer') && (
                <React.Fragment>
                    {label}
                    <TextInput
                        id={uniqueId}
                        type="number"
                        min={setting.type === 'positive_integer' ? '0' : setting.min}
                        max={setting.max}
                        step="1"
                        value={value}
                        onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                        forTextInput
                    />
                </React.Fragment>
            )}
            {(setting.type === 'string' || setting.type === 'untranslated') && (
                <React.Fragment>
                    {label}
                    <TextInput
                        id={uniqueId}
                        type="text"
                        value={value}
                        onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                        forTextInput
                    />
                </React.Fragment>
            )}
            {setting.type === 'color' && (
                <React.Fragment>
                    {label}
                    <ColorInput
                        id={uniqueId}
                        value={value}
                        onChange={e => SettingsStore.setAddonSetting(addonId, settingId, e.target.value)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                    />
                </React.Fragment>
            )}
            {setting.type === 'select' && (
                <React.Fragment>
                    {label}
                    <Select
                        value={value}
                        values={setting.potentialValues.map(({id, name}) => ({
                            id,
                            name: (translations && translations[`@settings-select-${settingId}-${id}`]) ||
                                addonTranslations[`${addonId}/@settings-select-${settingId}-${id}`] || name
                        }))}
                        onChange={v => SettingsStore.setAddonSetting(addonId, settingId, v)}
                        setting={setting}
                    />
                </React.Fragment>
            )}
        </div>
    );
};
Setting.propTypes = {
    addonId: PropTypes.string,
    translations: PropTypes.shape({}),
    setting: PropTypes.shape({
        type: PropTypes.string,
        id: PropTypes.string,
        name: PropTypes.string,
        min: PropTypes.number,
        max: PropTypes.number,
        default: PropTypes.oneOfType([PropTypes.string, PropTypes.number, PropTypes.bool]),
        potentialValues: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string,
            name: PropTypes.string
        })),
        if: PropTypes.shape({
            addonEnabled: PropTypes.oneOfType([PropTypes.string, PropTypes.arrayOf(PropTypes.string)]),
            // eslint-disable-next-line react/forbid-prop-types
            settings: PropTypes.object
        })
    }),
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.bool, PropTypes.number])
};

const Notice = ({
    type,
    text
}) => (
    <div
        className={styles.notice}
        type={type}
    >
        <img
            className={styles.noticeIcon}
            src={infoImage}
            alt=""
            draggable={false}
        />
        <div>
            {text}
        </div>
    </div>
);
Notice.propTypes = {
    type: PropTypes.string,
    text: PropTypes.string
};

const Presets = ({
    addonId,
    presets,
    translations
}) => (
    <div className={classNames(styles.setting, styles.presets)}>
        <div className={styles.settingLabel}>
            {settingsTranslations.presets}
        </div>
        {presets.map(preset => {
            const presetId = preset.id;
            const name = (translations && translations[`@preset-name-${presetId}`]) ||
                addonTranslations[`${addonId}/@preset-name-${presetId}`] || preset.name;
            const description = (translations && translations[`@preset-description-${presetId}`]) ||
                addonTranslations[`${addonId}/@preset-description-${presetId}`] || preset.description;
            return (
                <button
                    key={presetId}
                    title={description}
                    className={classNames(styles.button, styles.presetButton)}
                    onClick={() => SettingsStore.applyAddonPreset(addonId, presetId)}
                >
                    {name}
                </button>
            );
        })}
    </div>
);
Presets.propTypes = {
    addonId: PropTypes.string,
    translations: PropTypes.shape({}),
    presets: PropTypes.arrayOf(PropTypes.shape({
        name: PropTypes.string,
        id: PropTypes.string,
        description: PropTypes.string,
        values: PropTypes.shape({})
    }))
};

const Addon = ({
    id,
    settings,
    manifest,
    extended
}) => (
    <div className={classNames(styles.addon, {[styles.addonDirty]: settings.dirty})}>
        <div className={styles.addonHeader}>
            <label className={styles.addonTitle}>
                <div className={styles.addonSwitch}>
                    <Switch
                        value={settings.enabled}
                        onChange={value => {
                            if (
                                !value ||
                                !manifest.tags.includes('danger') ||
                                confirm(settingsTranslations.enableDangerous)
                            ) {
                                SettingsStore.setAddonEnabled(id, value);
                            }
                        }}
                    />
                </div>
                {manifest.tags.includes('theme') ? (
                    <img
                        className={styles.extensionImage}
                        src={brushImage}
                        draggable={false}
                        alt=""
                    />
                ) : (
                    <img
                        className={styles.extensionImage}
                        src={extensionImage}
                        draggable={false}
                        alt=""
                    />
                )}
                <div className={styles.addonTitleText}>
                    {addonTranslations[`${id}/@name`] || manifest.name}
                </div>
                {extended && (
                    <div className={styles.addonId}>
                        {`(${id})`}
                    </div>
                )}
            </label>
            <Tags manifest={manifest} />
            {!settings.enabled && (
                <div className={styles.inlineDescription}>
                    {addonTranslations[`${id}/@description`] || manifest.description}
                </div>
            )}
            <div className={styles.addonOperations}>
                {settings.enabled && manifest.settings && (
                    <button
                        className={styles.resetButton}
                        onClick={() => SettingsStore.resetAddon(id)}
                        title={settingsTranslations.reset}
                    >
                        <img
                            src={undoImage}
                            className={styles.resetButtonImage}
                            alt={settingsTranslations.reset}
                            draggable={false}
                        />
                    </button>
                )}
            </div>
        </div>
        {settings.enabled && (
            <div className={styles.addonDetails}>
                <div className={styles.description}>
                    {addonTranslations[`${id}/@description`] || manifest.description}
                </div>
                {manifest.credits && (
                    <div className={styles.creditContainer}>
                        <span className={styles.creditTitle}>
                            {settingsTranslations.credits}
                        </span>
                        <CreditList credits={manifest.credits} />
                    </div>
                )}
                {manifest.info && (
                    manifest.info.map(info => (
                        <Notice
                            key={info.id}
                            type={info.type}
                            text={addonTranslations[`${id}/@info-${info.id}`] || info.text}
                        />
                    ))
                )}
                {manifest.noCompiler && (
                    <Notice
                        type="warning"
                        text={settingsTranslations.noCompiler}
                    />
                )}
                {manifest.settings && (
                    <div className={styles.settingContainer}>
                        {manifest.settings.map(setting => (
                            <Setting
                                key={setting.id}
                                addonId={id}
                                setting={setting}
                                value={settings[setting.id]}
                            />
                        ))}
                        {manifest.presets && (
                            <Presets
                                addonId={id}
                                presets={manifest.presets}
                            />
                        )}
                    </div>
                )}
            </div>
        )}
    </div>
);
Addon.propTypes = {
    id: PropTypes.string,
    settings: PropTypes.shape({
        enabled: PropTypes.bool,
        dirty: PropTypes.bool
    }),
    manifest: PropTypes.shape({
        name: PropTypes.string,
        description: PropTypes.string,
        credits: PropTypes.arrayOf(PropTypes.shape({})),
        info: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        })),
        settings: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        })),
        presets: PropTypes.arrayOf(PropTypes.shape({})),
        tags: PropTypes.arrayOf(PropTypes.string),
        noCompiler: PropTypes.bool
    }),
    extended: PropTypes.bool
};

const customText = (translations, key) => (translations && translations[key]) || null;

// 来源展示：文件夹导入时只取顶层目录名，网址保持完整
const formatPluginSource = sourceName => {
    if (!sourceName) return '';
    if (/^https?:\/\//i.test(sourceName)) return sourceName;
    return sourceName.split(/[\\/]/)[0];
};

// 自定义插件区块使用的图标路径（内联 SVG，跟随按钮文字颜色）
const ICON_PACKAGE = 'M20.54 5.23l-1.39-1.68A1.97 1.97 0 0 0 17.66 3H6.34c-.6 0-1.17.24-1.49.55' +
    'L3.46 5.23C3.17 5.55 3 5.95 3 6.5V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.5c0-.55-.17-.95-.46-1.27z' +
    'M12 17.5L6.5 12H10v-2h4v2h3.5L12 17.5zM5.12 5l.81-1h12l.94 1H5.12z';
const ICON_FOLDER = 'M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z';
const ICON_LINK = 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7' +
    'c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4' +
    'c2.76 0 5-2.24 5-5s-2.24-5-5-5z';
const ICON_DELETE = 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z';

const ImportIcon = ({path}) => (
    <svg
        className={styles['custom-plugins-import-icon']}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
    >
        <path d={path} />
    </svg>
);
ImportIcon.propTypes = {
    path: PropTypes.string.isRequired
};

// 自定义插件卡片：按标准 addon 渲染说明、作者、提示、设置项与预设
const CustomPluginCard = ({id, manifest, settings, translations, sourceName, fileCount, onToggle, onDelete}) => {
    const name = customText(translations, '@name') || manifest.name;
    const meta = [];
    const displaySource = formatPluginSource(sourceName);
    if (displaySource) meta.push(displaySource);
    if (typeof fileCount === 'number') {
        meta.push(settingsTranslations.customPluginsFiles.replace('{count}', fileCount));
    }
    const metaText = meta.join(' · ');
    return (
        <div className={classNames(styles.addon, styles['custom-addon'])}>
            <div className={styles.addonHeader}>
                <label className={styles.addonTitle}>
                    <div className={styles.addonSwitch}>
                        <Switch
                            value={settings.enabled}
                            onChange={value => onToggle(id, value)}
                            aria-label={name}
                        />
                    </div>
                    <img
                        className={styles.extensionImage}
                        src={manifest.tags.includes('theme') ? brushImage : extensionImage}
                        draggable={false}
                        alt=""
                    />
                    <div className={classNames(styles.addonTitleText, styles['custom-plugin-title-text'])}>
                        <span
                            className={styles['custom-plugin-name']}
                            title={name}
                        >
                            {name}
                        </span>
                        {metaText && (
                            <span
                                className={styles['custom-plugin-source']}
                                title={metaText}
                            >
                                {metaText}
                            </span>
                        )}
                    </div>
                </label>
                <Tags manifest={manifest} />
                <div className={styles.addonOperations}>
                    {settings.enabled && (manifest.settings || manifest.presets) && (
                        <button
                            className={styles.resetButton}
                            onClick={() => SettingsStore.resetAddon(id)}
                            title={settingsTranslations.reset}
                        >
                            <img
                                src={undoImage}
                                className={styles.resetButtonImage}
                                alt={settingsTranslations.reset}
                                draggable={false}
                            />
                        </button>
                    )}
                    <button
                        className={styles['custom-delete-button']}
                        onClick={() => onDelete(id)}
                        title={settingsTranslations.customPluginsDelete}
                        aria-label={settingsTranslations.customPluginsDelete}
                    >
                        <svg
                            className={styles['custom-delete-icon']}
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            focusable="false"
                        >
                            <path d={ICON_DELETE} />
                        </svg>
                    </button>
                </div>
            </div>
            {settings.enabled && (
                <div className={styles.addonDetails}>
                    <div className={styles.description}>
                        {customText(translations, '@description') ||
                            manifest.description || settingsTranslations.customPluginsNoDescription}
                    </div>
                    {manifest.credits && manifest.credits.length > 0 && (
                        <div className={styles.creditContainer}>
                            <span className={styles.creditTitle}>
                                {settingsTranslations.credits}
                            </span>
                            <CreditList credits={manifest.credits} />
                        </div>
                    )}
                    {manifest.info && manifest.info.map((info, index) => {
                        const text = (info.id && customText(translations, `@info-${info.id}`)) || info.text;
                        if (!text) return null;
                        return (
                            <Notice
                                key={info.id || index}
                                type={info.type}
                                text={text}
                            />
                        );
                    })}
                    {(manifest.settings || manifest.presets) && (
                        <div className={styles.settingContainer}>
                            {manifest.settings && manifest.settings.map(setting => (
                                <Setting
                                    key={setting.id}
                                    addonId={id}
                                    setting={setting}
                                    value={settings[setting.id]}
                                    translations={translations}
                                />
                            ))}
                            {manifest.presets && (
                                <Presets
                                    addonId={id}
                                    presets={manifest.presets}
                                    translations={translations}
                                />
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
CustomPluginCard.propTypes = {
    id: PropTypes.string,
    manifest: PropTypes.shape({
        name: PropTypes.string,
        description: PropTypes.string,
        tags: PropTypes.arrayOf(PropTypes.string),
        credits: PropTypes.arrayOf(PropTypes.shape({
            name: PropTypes.string,
            link: PropTypes.string
        })),
        info: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string,
            type: PropTypes.string,
            text: PropTypes.string
        })),
        settings: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        })),
        presets: PropTypes.arrayOf(PropTypes.shape({})),
        userscripts: PropTypes.arrayOf(PropTypes.shape({})),
        userstyles: PropTypes.arrayOf(PropTypes.shape({}))
    }),
    settings: PropTypes.shape({
        enabled: PropTypes.bool
    }),
    translations: PropTypes.shape({}),
    sourceName: PropTypes.string,
    fileCount: PropTypes.number,
    onToggle: PropTypes.func,
    onDelete: PropTypes.func
};

const Dirty = props => (
    <div className={styles.dirtyOuter}>
        <div className={styles.dirtyInner}>
            {settingsTranslations.dirty}
            {props.onReloadNow && (
                <button
                    className={classNames(styles.button, styles.dirtyButton)}
                    onClick={props.onReloadNow}
                >
                    {settingsTranslations.dirtyButton}
                </button>
            )}
        </div>
    </div>
);
Dirty.propTypes = {
    onReloadNow: PropTypes.func
};

const UnsupportedAddons = ({addons: addonList}) => (
    <div className={styles.unsupportedContainer}>
        <span className={styles.unsupportedText}>
            {settingsTranslations.unsupported}
        </span>
        {addonList.map(({id, manifest}, index) => (
            <span
                key={id}
                className={styles.unsupportedAddon}
            >
                {addonTranslations[`${id}/@name`] || manifest.name}
                {index !== addonList.length - 1 && (
                    ', '
                )}
            </span>
        ))}
    </div>
);
UnsupportedAddons.propTypes = {
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string,
        manifest: PropTypes.shape({
            name: PropTypes.string
        })
    }))
};

const InternalAddonList = ({addons, extended}) => (
    addons.map(({id, manifest, state}) => (
        <Addon
            key={id}
            id={id}
            settings={state}
            manifest={manifest}
            extended={extended}
        />
    ))
);

class AddonGroup extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            open: props.open
        };
    }
    render () {
        if (this.props.addons.length === 0) {
            return null;
        }
        return (
            <div className={styles.addonGroup}>
                <button
                    className={styles.addonGroupName}
                    onClick={() => {
                        this.setState({
                            open: !this.state.open
                        });
                    }}
                >
                    <div
                        className={styles.addonGroupExpandContainer}
                    >
                        <img
                            className={styles.addonGroupExpandIcon}
                            src={expandImageBlack}
                            data-open={this.state.open}
                            alt=""
                        />
                    </div>
                    {this.props.label.replace('{number}', this.props.addons.length)}
                </button>
                {this.state.open && (
                    <InternalAddonList
                        addons={this.props.addons}
                        extended={this.props.extended}
                    />
                )}
            </div>
        );
    }
}
AddonGroup.propTypes = {
    label: PropTypes.string,
    open: PropTypes.bool,
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        state: PropTypes.shape({}).isRequired,
        manifest: PropTypes.shape({}).isRequired
    })).isRequired,
    extended: PropTypes.bool.isRequired
};

const addonToSearchItem = ({id, manifest}) => {
    const texts = new Set();
    const addText = (score, text) => {
        if (text) {
            texts.add({
                score,
                text
            });
        }
    };
    addText(1, id);
    addText(1, manifest.name);
    addText(1, addonTranslations[`${id}/@name`]);
    addText(0.5, manifest.description);
    addText(0.5, addonTranslations[`${id}/@description`]);
    if (manifest.settings) {
        for (const setting of manifest.settings) {
            addText(0.25, setting.name);
            addText(0.25, addonTranslations[`${id}/@settings-name-${setting.id}`]);
        }
    }
    if (manifest.presets) {
        for (const preset of manifest.presets) {
            addText(0.1, preset.name);
            addText(0.1, addonTranslations[`${id}/@preset-name-${preset.id}`]);
            addText(0.1, preset.description);
            addText(0.1, addonTranslations[`${id}/@preset-description-${preset.id}`]);
        }
    }
    if (Array.isArray(manifest.tags)) {
        for (const tag of manifest.tags) {
            const key = `tags.${tag}`;
            if (settingsTranslations[key]) {
                addText(0.25, settingsTranslations[key]);
            }
        }
    }
    if (manifest.info) {
        for (const info of manifest.info) {
            addText(0.25, info.text);
            addText(0.25, addonTranslations[`${id}/@info-${info.id}`]);
        }
    }
    return texts;
};

class AddonList extends React.Component {
    constructor (props) {
        super(props);
        this.search = new Search(this.props.addons.map(addonToSearchItem));
        this.groups = [];
    }
    filterAddonsByTags (addons) {
        if (this.props.selectedTags.size === 0) {
            return addons;
        }
        return addons.filter(addon =>
            Array.from(this.props.selectedTags).some(tag =>
                addon.manifest.tags.includes(tag)
            )
        );
    }
    render () {
        let filteredAddons = this.props.addons;
        
        // Apply tag filtering first
        filteredAddons = this.filterAddonsByTags(filteredAddons);
        
        if (this.props.search) {
            // Rebuild search index with filtered addons
            const search = new Search(filteredAddons.map(addonToSearchItem));
            const addons = search.search(this.props.search)
                .slice(0, 20)
                .map(({index}) => filteredAddons[index]);
            if (addons.length === 0) {
                return (
                    <div className={styles.noResults}>
                        {settingsTranslations.noResults}
                    </div>
                );
            }
            return (
                <div>
                    <InternalAddonList
                        addons={addons}
                        extended={this.props.extended}
                    />
                </div>
            );
        }
        
        // Group filtered addons
        const groupedFilteredAddons = {
            new: {
                label: settingsTranslations.groupNew,
                open: true,
                addons: []
            },
            others: {
                label: settingsTranslations.groupOthers,
                open: true,
                addons: []
            },
            danger: {
                label: settingsTranslations.groupDanger,
                open: false,
                addons: []
            }
        };
        
        for (const addon of filteredAddons) {
            if (addon.manifest.tags.includes('new')) {
                groupedFilteredAddons.new.addons.push(addon);
            } else if (addon.manifest.tags.includes('danger') || addon.manifest.noCompiler) {
                groupedFilteredAddons.danger.addons.push(addon);
            } else {
                groupedFilteredAddons.others.addons.push(addon);
            }
        }
        
        return (
            <div>
                {Object.entries(groupedFilteredAddons).map(([id, {label, addons, open}]) => (
                    addons.length > 0 && (
                        <AddonGroup
                            key={id}
                            label={label}
                            open={open}
                            addons={addons}
                            extended={this.props.extended}
                        />
                    )
                ))}
            </div>
        );
    }
}
AddonList.propTypes = {
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        state: PropTypes.shape({}).isRequired,
        manifest: PropTypes.shape({}).isRequired
    })).isRequired,
    search: PropTypes.string.isRequired,
    selectedTags: PropTypes.instanceOf(Set).isRequired,
    extended: PropTypes.bool.isRequired
};

// 某些受限环境（如沙箱 iframe）会屏蔽 confirm 并返回 false / 抛错，导致导入、删除等操作静默中断。
// 此处兜底：confirm 不可用时放行操作（信任/删除确认由调用方的文案负责）。
const safeConfirm = message => {
    try {
        return confirm(message);
    } catch (e) {
        return true;
    }
};

class AddonSettingsComponent extends React.Component {
    constructor (props) {
        super(props);
        this.handleSettingStoreChanged = this.handleSettingStoreChanged.bind(this);
        this.handleReloadNow = this.handleReloadNow.bind(this);
        this.handleResetAll = this.handleResetAll.bind(this);
        this.handleExport = this.handleExport.bind(this);
        this.handleImport = this.handleImport.bind(this);
        this.handleKeyDown = this.handleKeyDown.bind(this);
        this.handleSearch = this.handleSearch.bind(this);
        this.handleClickSearchButton = this.handleClickSearchButton.bind(this);
        this.handleClickVersion = this.handleClickVersion.bind(this);
        this.searchRef = this.searchRef.bind(this);
        this.handleTagFilter = this.handleTagFilter.bind(this);
        this.handleClearAll = this.handleClearAll.bind(this);
        this.handleImportCustomPluginZip = this.handleImportCustomPluginZip.bind(this);
        this.handleImportCustomPluginFolder = this.handleImportCustomPluginFolder.bind(this);
        this.handleImportCustomPluginUrl = this.handleImportCustomPluginUrl.bind(this);
        this.handleToggleCustomPlugin = this.handleToggleCustomPlugin.bind(this);
        this.handleDeleteCustomPlugin = this.handleDeleteCustomPlugin.bind(this);
        this.searchBar = null;
        this.state = {
            loading: false,
            dirty: false,
            search: getInitialSearch(),
            extended: false,
            selectedTags: new Set(),
            customPlugins: [],
            ...this.readFullAddonState()
        };
        if (Channels.changeChannel) {
            Channels.changeChannel.addEventListener('message', () => {
                // 先同步自定义插件注册表，再重读本地存储与完整状态
                CustomPlugins.refreshFromDB().then(() => {
                    SettingsStore.readLocalStorage();
                    this.setState({
                        customPlugins: CustomPlugins.getAll(),
                        ...this.readFullAddonState()
                    });
                });
            });
        }
    }
    componentDidMount () {
        SettingsStore.addEventListener('setting-changed', this.handleSettingStoreChanged);
        document.body.addEventListener('keydown', this.handleKeyDown);
        // 启动时从 IndexedDB 恢复自定义插件列表，再重读本地存储恢复其开关状态
        CustomPlugins.refreshFromDB().then(() => {
            SettingsStore.readLocalStorage();
            this.setState({
                customPlugins: CustomPlugins.getAll(),
                ...this.readFullAddonState()
            });
        });
    }
    componentDidUpdate (prevProps, prevState) {
        if (this.state.search !== prevState.search) {
            clearHash();
        }
    }
    componentWillUnmount () {
        SettingsStore.removeEventListener('setting-changed', this.handleSettingStoreChanged);
        document.body.removeEventListener('keydown', this.handleKeyDown);
    }
    readFullAddonState () {
        const result = {};
        for (const [id, manifest] of Object.entries(supportedAddons)) {
            const enabled = SettingsStore.getAddonEnabled(id);
            const addonState = {
                enabled: enabled,
                dirty: false
            };
            if (manifest.settings) {
                for (const setting of manifest.settings) {
                    addonState[setting.id] = SettingsStore.getAddonSetting(id, setting.id);
                }
            }
            result[id] = addonState;
        }
        return result;
    }
    handleSettingStoreChanged (e) {
        const {addonId, settingId, value} = e.detail;
        // If channels are unavailable, every change requires reload.
        const reloadRequired = e.detail.reloadRequired || !Channels.changeChannel;
        this.setState(state => {
            const newState = {
                [addonId]: {
                    ...state[addonId],
                    [settingId]: value,
                    dirty: true
                }
            };
            if (reloadRequired) {
                newState.dirty = true;
            }
            return newState;
        });
        if (!reloadRequired) {
            postThrottledSettingsChange(SettingsStore.store);
        }
    }
    handleReloadNow () {
        // Value posted does not matter
        Channels.reloadChannel.postMessage(0);
        this.setState({
            dirty: false
        });
        for (const addonId of Object.keys(supportedAddons)) {
            if (this.state[addonId].dirty) {
                this.setState(state => ({
                    [addonId]: {
                        ...state[addonId],
                        dirty: false
                    }
                }));
            }
        }
    }
    handleResetAll () {
        if (confirm(settingsTranslations.confirmResetAll)) {
            SettingsStore.resetAllAddons();
            this.setState({
                search: ''
            });
        }
    }
    handleExport () {
        const exportedData = SettingsStore.export({
            theme
        });
        this.props.onExportSettings(exportedData);
    }
    handleImport () {
        const fileSelector = document.createElement('input');
        fileSelector.type = 'file';
        fileSelector.accept = '.json';
        document.body.appendChild(fileSelector);
        fileSelector.click();
        document.body.removeChild(fileSelector);
        fileSelector.addEventListener('change', async () => {
            const file = fileSelector.files[0];
            if (!file) {
                return;
            }
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                SettingsStore.import(data);
                this.setState({
                    search: ''
                });
            } catch (e) {
                console.error(e);
                alert(e);
            }
        });
    }
    handleSearch (e) {
        const value = e.target.value;
        this.setState({
            search: value
        });
    }
    handleClickSearchButton () {
        this.setState({
            search: ''
        });
        this.searchBar.focus();
    }
    handleClickVersion () {
        this.setState({
            extended: !this.state.extended
        });
    }
    searchRef (searchBar) {
        this.searchBar = searchBar;

        // Only focus search bar if we have no initial search
        if (searchBar && this.state.search === '') {
            searchBar.focus();
        }
    }
    handleKeyDown (e) {
        const key = e.key;
        if (key.length === 1 && key !== ' ' && e.target === document.body && !(e.ctrlKey || e.metaKey || e.altKey)) {
            this.searchBar.focus();
        }
        // Only preventDefault() if the search bar isn't already focused so
        // that we don't break the browser's builtin ctrl+f
        if (key === 'f' && (e.ctrlKey || e.metaKey) && document.activeElement !== this.searchBar) {
            this.searchBar.focus();
            e.preventDefault();
        }
    }
    handleTagFilter (tag) {
        this.setState(state => {
            const newSelectedTags = new Set(state.selectedTags);
            if (newSelectedTags.has(tag)) {
                newSelectedTags.delete(tag);
            } else {
                newSelectedTags.add(tag);
            }
            return {
                selectedTags: newSelectedTags
            };
        });
    }
    handleClearAll () {
        this.setState({
            selectedTags: new Set()
        });
    }
    // ---- 自定义插件（标准 TurboWarp addon 包）----
    // 通用入库流程：信任确认 -> 校验并注册标准 addon 包 -> 通知主窗口
    async importCustomPluginPackage (pkg, sourceName) {
        // 先校验格式再弹信任确认，避免无效包先吓用户一次
        CustomPlugins.validate(pkg.manifest, pkg.files, pkg.l10n);
        if (!safeConfirm(settingsTranslations.customPluginsTrust)) {
            return;
        }
        const id = await CustomPlugins.add(pkg.manifest, pkg.files, {
            trusted: true,
            sourceName,
            l10n: pkg.l10n,
            packageId: pkg.packageId
        });
        // 与原生 addon 一致：enabledByDefault 的插件导入后立即启用并热加载
        if (CustomPlugins.getManifest(id).enabledByDefault) {
            SettingsStore.setAddonEnabled(id, true);
        }
        this.setState({customPlugins: CustomPlugins.getAll()});
        // 通知主窗口同步（主窗口收到 changeChannel 后会自动 refreshFromDB）
        postThrottledSettingsChange(SettingsStore.store);
        console.info(`[Custom Plugins] 已导入自定义插件: ${sourceName}`);
        alert(settingsTranslations.customPluginsImportSuccess);
    }
    handleImportCustomPluginZip (e) {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) {
            return;
        }
        (async () => {
            try {
                const pkg = await readPluginZip(file, file.name);
                await this.importCustomPluginPackage(pkg, file.name);
            } catch (err) {
                alert(`${settingsTranslations.customPluginsImportError} ${err.message}`);
            }
        })();
    }
    handleImportCustomPluginFolder (e) {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (!files.length) {
            return;
        }
        (async () => {
            try {
                const sourceName = files[0].webkitRelativePath || 'folder';
                const pkg = await readPluginFiles(files, sourceName);
                await this.importCustomPluginPackage(pkg, sourceName);
            } catch (err) {
                alert(`${settingsTranslations.customPluginsImportError} ${err.message}`);
            }
        })();
    }
    handleImportCustomPluginUrl () {
        const url = prompt(settingsTranslations.customPluginsUrlPrompt);
        if (!url) {
            return;
        }
        fetch(url)
            .then(response => {
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
                return response.arrayBuffer();
            })
            .then(buffer => readPluginZip(buffer, url))
            .then(pkg => this.importCustomPluginPackage(pkg, url))
            .catch(err => alert(`${settingsTranslations.customPluginsUrlError} ${err.message}`));
    }
    handleToggleCustomPlugin (id, enabled) {
        // 首次启用需要用户确认信任（不信任则拒绝启用）
        if (enabled && !CustomPlugins.isTrusted(id)) {
            if (!safeConfirm(settingsTranslations.customPluginsTrust)) {
                return;
            }
            CustomPlugins.setTrusted(id, true).catch(err => {
                console.warn('[Custom Plugins] 保存信任状态失败:', err);
            });
        }
        SettingsStore.setAddonEnabled(id, enabled);
    }
    handleDeleteCustomPlugin (id) {
        if (!safeConfirm(settingsTranslations.customPluginsDeleteConfirm)) {
            return;
        }
        (async () => {
            try {
                // 先禁用再删除，避免残留运行实例
                SettingsStore.setAddonEnabled(id, false);
                await CustomPlugins.remove(id);
                SettingsStore.forgetAddon(id);
                this.setState({customPlugins: CustomPlugins.getAll()});
                postThrottledSettingsChange(SettingsStore.store);
            } catch (err) {
                alert(`${settingsTranslations.customPluginsDeleteError} ${err.message}`);
            }
        })();
    }
    render () {
        const addonState = Object.entries(supportedAddons).map(([id, manifest]) => ({
            id,
            manifest,
            state: this.state[id]
        }));
        const unsupported = Object.entries(unsupportedAddons).map(([id, manifest]) => ({
            id,
            manifest
        }));
        // 自定义插件状态（每个插件实时读取设置存储）
        const customAddonState = this.state.customPlugins.map(plugin => ({
            ...plugin,
            translations: CustomPlugins.getTranslations(plugin.id, locale),
            settings: {
                enabled: SettingsStore.getAddonEnabled(plugin.id),
                ...(plugin.manifest.settings || []).reduce((acc, setting) => {
                    acc[setting.id] = SettingsStore.getAddonSetting(plugin.id, setting.id);
                    return acc;
                }, {})
            }
        }));
        return (
            <div className={styles.container}>
                <div className={styles.header}>
                    <div className={styles.section}>
                        <div className={styles.headerTitle}>
                            <img
                                className={styles.headerTitleIcon}
                                src={extensionImage}
                                alt=""
                                draggable={false}
                            />
                            <span>{settingsTranslations.title}</span>
                        </div>
                        <div className={styles.searchContainer}>
                            <input
                                className={styles.searchInput}
                                value={this.state.search}
                                onChange={this.handleSearch}
                                placeholder={settingsTranslations.search}
                                aria-label={settingsTranslations.search}
                                ref={this.searchRef}
                                spellCheck="false"
                            />
                            <div
                                className={styles.searchButton}
                                onClick={this.handleClickSearchButton}
                            />
                        </div>
                        <a
                            href={FEEDBACK_URL}
                            target="_blank"
                            rel="noreferrer"
                            className={styles.feedbackButtonOuter}
                        >
                            <span className={styles.feedbackButtonInner}>
                                {settingsTranslations.addonFeedback}
                            </span>
                        </a>
                    </div>
                    {this.state.dirty && (
                        <Dirty
                            onReloadNow={Channels.reloadChannel ? this.handleReloadNow : null}
                        />
                    )}
                </div>
                <div className={styles.addons}>
                    {!this.state.loading && (
                        <div className={styles.section}>
                            <div className={styles.layout}>
                                <aside className={styles.sidebar}>
                                    <TagFilter
                                        tags={allTags}
                                        selectedTags={this.state.selectedTags}
                                        onTagToggle={this.handleTagFilter}
                                        onClearAll={this.handleClearAll}
                                    />
                                    <div className={styles.sidebarActions}>
                                        <div className={styles.sidebarActionsLabel}>
                                            {settingsTranslations.addonActions}
                                        </div>
                                        <button
                                            className={classNames(styles.button, styles.resetAllButton)}
                                            onClick={this.handleResetAll}
                                        >
                                            {settingsTranslations.resetAll}
                                        </button>
                                        <button
                                            className={classNames(styles.button, styles.exportButton)}
                                            onClick={this.handleExport}
                                        >
                                            {settingsTranslations.export}
                                        </button>
                                        <button
                                            className={classNames(styles.button, styles.importButton)}
                                            onClick={this.handleImport}
                                        >
                                            {settingsTranslations.import}
                                        </button>
                                    </div>
                                </aside>
                                <div className={styles.content}>
                                    <div className={styles['custom-plugins-section']}>
                                        <div className={styles['custom-plugins-header']}>
                                            <img
                                                className={styles['custom-plugins-header-icon']}
                                                src={extensionImage}
                                                alt=""
                                                draggable={false}
                                            />
                                            <span className={styles['custom-plugins-title']}>
                                                {settingsTranslations.customPlugins}
                                            </span>
                                            {customAddonState.length > 0 && (
                                                <span className={styles['custom-plugins-count']}>
                                                    {customAddonState.length}
                                                </span>
                                            )}
                                        </div>
                                        <div className={styles['custom-plugins-description']}>
                                            {settingsTranslations.customPluginsDescription}
                                        </div>
                                        {customAddonState.length === 0 && (
                                            <div className={styles['custom-plugins-empty']}>
                                                <img
                                                    className={styles['custom-plugins-empty-icon']}
                                                    src={extensionImage}
                                                    alt=""
                                                    draggable={false}
                                                />
                                                <span>{settingsTranslations.customPluginsEmpty}</span>
                                            </div>
                                        )}
                                        {customAddonState.map(plugin => (
                                            <CustomPluginCard
                                                key={plugin.id}
                                                id={plugin.id}
                                                manifest={plugin.manifest}
                                                settings={plugin.settings}
                                                translations={plugin.translations}
                                                sourceName={plugin.sourceName}
                                                fileCount={plugin.fileCount}
                                                onToggle={this.handleToggleCustomPlugin}
                                                onDelete={this.handleDeleteCustomPlugin}
                                            />
                                        ))}
                                        <div className={styles['custom-plugins-actions']}>
                                            <span className={styles['custom-plugins-actions-label']}>
                                                {settingsTranslations.customPluginsImport}
                                            </span>
                                            <button
                                                className={classNames(
                                                    styles.button,
                                                    styles['custom-plugins-import-button']
                                                )}
                                                onClick={() => this.zipInputRef.click()}
                                            >
                                                <ImportIcon path={ICON_PACKAGE} />
                                                {settingsTranslations.customPluginsImportFile}
                                            </button>
                                            <button
                                                className={classNames(
                                                    styles.button,
                                                    styles['custom-plugins-import-button']
                                                )}
                                                onClick={() => this.folderInputRef.click()}
                                            >
                                                <ImportIcon path={ICON_FOLDER} />
                                                {settingsTranslations.customPluginsImportFolder}
                                            </button>
                                            <button
                                                className={classNames(
                                                    styles.button,
                                                    styles['custom-plugins-import-button']
                                                )}
                                                onClick={this.handleImportCustomPluginUrl}
                                            >
                                                <ImportIcon path={ICON_LINK} />
                                                {settingsTranslations.customPluginsImportUrl}
                                            </button>
                                            <input
                                                ref={el => {
                                                    this.zipInputRef = el;
                                                }}
                                                type="file"
                                                accept=".zip,application/zip"
                                                hidden
                                                onChange={this.handleImportCustomPluginZip}
                                            />
                                            <input
                                                ref={el => {
                                                    this.folderInputRef = el;
                                                    if (el) {
                                                        el.setAttribute('webkitdirectory', '');
                                                        el.setAttribute('directory', '');
                                                        el.multiple = true;
                                                    }
                                                }}
                                                type="file"
                                                hidden
                                                onChange={this.handleImportCustomPluginFolder}
                                            />
                                        </div>
                                    </div>
                                    <AddonList
                                        addons={addonState}
                                        search={this.state.search}
                                        selectedTags={this.state.selectedTags}
                                        extended={this.state.extended}
                                    />
                                    <footer className={styles.footer}>
                                        {unsupported.length ? (
                                            <UnsupportedAddons
                                                addons={unsupported}
                                            />
                                        ) : null}
                                        <span
                                            className={styles.version}
                                            onClick={this.handleClickVersion}
                                        >
                                            {this.state.extended ?
                                            // Don't bother translating, pretty much no one will ever see this.
                                            // eslint-disable-next-line max-len
                                                `You have enabled debug mode. (Addons version ${upstreamMeta.commit})` :
                                                `Addons version ${upstreamMeta.commit}`}
                                        </span>
                                    </footer>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        );
    }
}
AddonSettingsComponent.propTypes = {
    onExportSettings: PropTypes.func
};

export default AddonSettingsComponent;
