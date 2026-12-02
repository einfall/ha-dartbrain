import {useContext,useLayoutEffect,useRef} from 'react';
import {Modal,ModalStackContext,type ModalProps} from '@mantine/core';

/** Gallery editors unmount on close. Remove their stack entry so Escape returns to the parent. */
export function CollectionModal(props:ModalProps){
 const stack=useContext(ModalStackContext);
 const current=useRef(stack);current.current=stack;
 useLayoutEffect(()=>()=>{if(props.stackId)current.current?.removeModal(props.stackId);},[props.stackId]);
 return <Modal {...props}/>;
}
CollectionModal.Stack=Modal.Stack;
