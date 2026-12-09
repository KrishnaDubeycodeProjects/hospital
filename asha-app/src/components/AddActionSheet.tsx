/** ＋ sheet (ASHA): three big tiles — New family · Start check-up · Referrals. */
import React from 'react';
import { View, StyleSheet } from 'react-native';
import { HousePlus, ClipboardPlus, Route } from 'lucide-react-native';
import { Sheet, Tile, space, useTr } from '../ui';

interface Props {
  visible: boolean;
  onClose: () => void;
  onNewFamily: () => void;
  onStartSurvey: () => void;
  onReferral: () => void;
}

export const AddActionSheet: React.FC<Props> = ({ visible, onClose, onNewFamily, onStartSurvey, onReferral }) => {
  const tr = useTr();
  const pick = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <Sheet visible={visible} scrollable onClose={onClose} title={tr('Add new', 'नवीन जोडा')} closeLabel={tr('Close', 'बंद करा')}>
      <View style={styles.row}>
        <Tile icon={HousePlus} label={tr('New family', 'नवीन कुटुंब')} tone="accent" onPress={pick(onNewFamily)} />
        <Tile icon={ClipboardPlus} label={tr('Start check-up', 'तपासणी सुरू')} tone="green" onPress={pick(onStartSurvey)} />
        <Tile icon={Route} label={tr('Referral', 'संदर्भ')} tone="red" onPress={pick(onReferral)} />
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
});
